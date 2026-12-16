import {createElement} from 'react';
import {createRoot, Root} from 'react-dom/client';
import {
  DataDiagramModel,
  DataLocaleProvider,
  DataProvider,
  DataProviderLookupParams,
  DecoratedDataProvider,
  DecoratedDataProviderOptions,
  DecoratedMethodName,
  DefaultWorkspace,
  SerializedDiagram,
  SparqlDataProvider,
  useLoadedWorkspace,
  Workspace,
  WorkspaceContext
} from '@reactodia/workspace';
import {blockingDefaultLayout} from '@reactodia/workspace/layout-sync';
import {ReactodiaAppProps} from './models/reactodia-app-props';
import {ResourceLinkLocaleProvider} from './locale/resource-link-locale-provider';
import {Triple} from './models/triple';
import {TRANSLATIONS} from './i18n/translations';
import {LanguageKey} from './i18n/language-key';
import {service} from './providers/service/service-inject';
import {DiagramService} from './services/diagram/diagram.service';
import {GraphReplaceService} from './graph-replace/graph-replace.service';
import {DiagramChangeSubscription} from './models/diagram-change-subscription';
import {DiagramStorageService} from './services/diagram-storage/diagram-storage.service';
import {EventService} from './services/event/event.service';
import {ErrorService} from './services/error/error.service';
import {ErrorCode} from './models/error/error-code';
import {EventType} from './models/event/event-type';
import {SubscriptionList} from './models/subscription-list';
import {resolveTypeStyle} from './styles/type-style.resolver';
import {toWorkspaceProps, UiConfigProps} from './ui-config/ui-config-mapper';

/**
 * Reactodia ships English as its built-in default bundle, so the English bundle only adds our own keys.
 * Other languages are layered on top as partial bundles; unknown codes fall back to English.
 *
 * Reactodia never re-reads the translations, so the component must be remounted
 * to switch the UI language (handled in `graphwise-reactodia.tsx`).
 */
function translationsForLanguage(language: LanguageKey): readonly object[] {
  const translation = TRANSLATIONS[language];
  return translation ? [translation] : [];
}

/**
 * The workspace context captured from the Workspace `ref` once it mounts.
 * Used to drive the diagram imperatively from {@link updateReactodia}, which
 * runs outside React and therefore cannot call the `useWorkspace` hook.
 */
let workspaceContext: WorkspaceContext | null = null;

/**
 * Active listeners that persist diagram edits to local storage. Populated when the workspace
 * mounts and released in {@link unmountReactodia}, so persistence follows the same lifecycle as
 * the React root.
 */
const subscriptions = new SubscriptionList();

let diagramStorageSubscription: DiagramChangeSubscription | undefined;

/**
 * The local storage key the diagram is persisted under, see `ReactodiaConfig.storageKey`.
 */
let storageKey = DiagramStorageService.DEFAULT_STORAGE_KEY;

/**
 * The `DefaultWorkspace` props from the host's UI configuration. Kept across reloads, so unknown values are reported
 * once, and cleared in {@link unmountReactodia}.
 */
let uiConfigProps: UiConfigProps | undefined;

const diagramService = service(DiagramService);
const graphReplaceService = service(GraphReplaceService);
const diagramStorageService = service(DiagramStorageService);
const eventService = service(EventService);
const errorService = service(ErrorService);

/**
 * Emits a {@link EventType.TEXT_SEARCH} event for each text lookup.
 */
function emitTextSearch(method: DecoratedMethodName, params: DataProviderLookupParams): void {
  if (method === 'lookup' && params.text) {
    eventService.emit({type: EventType.TEXT_SEARCH});
  }
}

/**
 * Reports every failed data provider call, unless the call was aborted, and passes the failure on to the caller.
 */
const reportDataFetchError: DecoratedDataProviderOptions['decorator'] = async (_method, params, body) => {
  try {
    return await body(params);
  } catch (error) {
    if (!params.signal?.aborted) {
      errorService.report(ErrorCode.DATA_FETCH, error);
    }
    throw error;
  }
};

/**
 * Builds a Reactodia {@link SparqlDataProvider} for the given endpoint using the supplied
 * query preset. The host owns the query configuration and always passes it in via props.
 * The provider is decorated, so its failed calls are reported and its text lookups emit an event.
 */
function createDataProvider(props: ReactodiaAppProps): DataProvider {
  const {currentRepository, config, providerSettings} = props;
  const baseProvider = new SparqlDataProvider({
    endpointUrl: currentRepository,
    queryMethod: 'POST',
    queryFunction: config.queryFunction
  }, providerSettings);
  return new DecoratedDataProvider({
    baseProvider,
    decorator: (method, params, body) => {
      emitTextSearch(method, params);
      return reportDataFetchError(method, params, body);
    }
  });
}

/**
 * Places the seed entities on the canvas. Each IRI is added as a placeholder element, and data is then loaded for the
 * respective nodes using the {@link DataDiagramModel.requestData} method.
 */
async function seedIrisToCanvas(context: WorkspaceContext, dataProvider: DataProvider, locale: DataLocaleProvider, seed: string[], signal: AbortSignal): Promise<void> {
  const {model, performLayout} = context;
  // not createNewDiagram, since it drops the locale
  await model.importLayout({dataProvider, locale, signal});
  for (const iri of seed) {
    model.createElement(iri);
  }
  await model.requestData();
  await performLayout({signal});
}

/**
 * Places a pre-resolved graph (e.g. a CONSTRUCT query result) on the canvas. The difference between this and
 * {@link seedIrisToCanvas} is that this method does not request link data from the SPARQL endpoint, since describe/construct
 * queries are not persisted in the DB. Here we expect provided links and query for element data only
 */
async function seedGraphToCanvas(context: WorkspaceContext, dataProvider: DataProvider, locale: DataLocaleProvider, links: readonly Triple[], signal: AbortSignal): Promise<void> {
  const {model, performLayout} = context;
  // not createNewDiagram, since it drops the locale
  await model.importLayout({dataProvider, locale, signal});
  const uniqueIris = new Set<string>();

  links.forEach((link) => {
    uniqueIris.add(link.source);
    uniqueIris.add(link.target);
    // this is a createOrGet, regardless of the name, so we don't need to worry about duplicates.
    model.createElement(link.source);
    model.createElement(link.target);

    link.rawPredicates?.forEach((predicate) => {
      model.createLinks({
        linkTypeId: predicate,
        sourceId: link.source,
        targetId: link.target,
        properties: {}
      });
    });
  });

  await model.requestElementData(Array.from(uniqueIris));
  await performLayout({signal});
}

/**
 * Subscribes to the model's changes so diagram edits are persisted to local storage. The
 * subscription is tracked in {@link subscriptions} so it is released together with the React
 * root in {@link unmountReactodia}.
 */
function onDiagramChange(model: DataDiagramModel): void {
  subscribeToDiagramChange(model);
}

/**
 * Starts persisting the model's edits to local storage, keeping the subscription in {@link diagramStorageSubscription}.
 *
 * @param model The diagram model whose edits are persisted.
 */
function subscribeToDiagramChange(model: DataDiagramModel): void {
  diagramStorageSubscription?.();
  diagramStorageSubscription = diagramService.subscribeToDiagramChange(model, (diagram) => diagramStorageService.save(storageKey, diagram));
  subscriptions.add(diagramStorageSubscription);
}

/**
 * Subscribes to the host's "clear persisted diagram" command so the saved layout is dropped on
 * request (e.g. before a fresh seed should take precedence over previously saved edits). The
 * subscription is tracked in {@link subscriptions} so it is released together with the React
 * root in {@link unmountReactodia}.
 *
 * @param model The diagram model whose edits are persisted
 */
function onClearDiagramStorage(model: DataDiagramModel): void {
  subscriptions.add(
    eventService.subscribeToClearDiagramStorage(() => {
      // re-subscribe, to avoid any pending debounced saves, which may write over the cleared diagram
      subscribeToDiagramChange(model);
      diagramStorageService.clear(storageKey);
    })
  );
}

/**
 * The Reactodia workspace React component.
 *
 * Authored with `React.createElement` (no TSX) on purpose, since there are differences in stencil and react
 *
 * Without a seed the canvas starts empty and the user populates it through the workspace
 * search bar (Reactodia's `DefaultWorkspace` unified search), backed by the SPARQL data
 * provider's lookup. With a seed, the seeded nodes are placed on the canvas on startup.
 */
function ReactodiaApp(props: ReactodiaAppProps) {
  const {language, config} = props;
  const currentDiagram = props.isReload ? exportReactodiaLayout() : undefined

  const {onMount} = useLoadedWorkspace(async ({context, signal}) => {
    workspaceContext = context;
    storageKey = config.storageKey ?? DiagramStorageService.DEFAULT_STORAGE_KEY;
    const {model} = context;
    onDiagramChange(model);
    onClearDiagramStorage(model);
    graphReplaceService.setConfirmGraphReplace(config.confirmGraphReplace);
    const dataProvider = createDataProvider(props);
    const locale = new ResourceLinkLocaleProvider({model, translation: context.translation}, config.getResourceLinkUrl);
    const isReload = props.isReload;
    const savedDiagram = diagramStorageService.load(storageKey);

    try {
      if (isReload) {
        // Reload the diagram that is currently on the canvas. This may happen when the host changes the provider
        // settings, or when the user switches the language at runtime, since there is no existing mechanism to
        // re-translate the UI at runtime (not for the UI labels at least)
        await diagramService.importDiagram(model, dataProvider, locale, currentDiagram, signal);
      } else if (config.seedIris?.length) {
        await seedIrisToCanvas(context, dataProvider, locale, config.seedIris, signal);
      } else if (config.seedGraph?.length) {
        await seedGraphToCanvas(context, dataProvider, locale, config.seedGraph, signal);
      } else {
        // Restore the previously saved layout when present, otherwise start empty. Either way this binds the
        // data provider (savedDiagram is undefined -> empty diagram), so the unified search/lookup works.
        await diagramService.importDiagram(model, dataProvider, locale, savedDiagram, signal);
      }
    } catch (error) {
      if (!signal.aborted) {
        errorService.report(ErrorCode.DIAGRAM_LOAD, error);
      }
      // rethrow, so the workspace shows the failure on its loading spinner
      throw error;
    }
  }, [language]);

  /**
   * From the documentation
   *
   * return (
   *     <Reactodia.Workspace ref={onMount}
   *       defaultLayout={defaultLayout}>
   *       <Reactodia.DefaultWorkspace />
   *     </Reactodia.Workspace>
   *   );
   */
  return createElement(
    Workspace,
    {
      ref: onMount,
      defaultLayout: blockingDefaultLayout,
      defaultLanguage: language,
      translations: translationsForLanguage(language),
      typeStyleResolver: resolveTypeStyle
    } as never,
    createElement(DefaultWorkspace, {
      colorScheme: props.theme,
      ...uiConfigProps
    })
  );
}

/**
 * Mounts the Reactodia application into the given container and returns the React root.
 */
export function mountReactodia(container: HTMLElement, props: ReactodiaAppProps): Root {
  uiConfigProps ??= toWorkspaceProps(props.config.ui);
  const root = createRoot(container);
  root.render(createElement(ReactodiaApp, props));
  return root;
}

/**
 * Re-points the diagram at a new SPARQL endpoint by recreating it with a fresh data provider.
 * The canvas is reset to empty, matching the initial mount, since the data of another repository
 * has nothing to do with the current graph. A failure is reported, not thrown.
 */
export async function updateReactodia(props: ReactodiaAppProps): Promise<void> {
  if (!workspaceContext) {
    return;
  }
  const {model} = workspaceContext;
  const dataProvider = createDataProvider(props);
  try {
    // not createNewDiagram, since it drops the locale
    await model.importLayout({dataProvider, locale: model.locale});
  } catch (error) {
    errorService.report(ErrorCode.DIAGRAM_LOAD, error);
  }
}

/**
 * Serializes the current diagram so it can be restored after a remount (e.g. when a
 * language change rebuilds the workspace). Returns `undefined` if nothing is mounted yet.
 */
export function exportReactodiaLayout(): SerializedDiagram | undefined {
  return workspaceContext?.model.exportLayout();
}

/**
 * Unmounts the Reactodia application.
 */
export function unmountReactodia(root: Root): void {
  // save the edits made within the debounce window, so they are not lost when the host leaves the view
  diagramStorageSubscription?.flush();
  subscriptions.unsubscribeAll();
  uiConfigProps = undefined;
  root.unmount();
}
