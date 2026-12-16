import {ConfirmGraphReplace} from './graph-replace/confirm-graph-replace';
import {SparqlQueryFunction} from './sparql/sparql-query-function';
import {ResourceLinkUrlFunction} from './resource-link/resource-link-url-function';
import {Triple} from './triple';
import {UiConfig} from './ui/ui-config';

/**
 * Host-supplied configuration read once when the workspace mounts (not reactive).
 *
 * Groups the inputs the host wires up before the graph is created: the SPARQL transport
 * and the optional set of entities to pre-populate the canvas with. Passed to the
 * `graphwise-reactodia` component as a single DOM property (an object, not an attribute).
 */
export interface ReactodiaConfig {
  /**
   * HTTP transport for the SPARQL requests. Set by the host so requests go through the host's
   * HTTP layer (auth, interceptors) instead of a built-in `fetch`.
   */
  queryFunction: SparqlQueryFunction;

  /**
   * The URL a node's resource link leads to; it opens in a new tab. Not called for blank nodes.
   * When omitted, the link leads to the node's IRI.
   */
  getResourceLinkUrl?: ResourceLinkUrlFunction;

  /**
   * IRIs of the elements(nodes) to place on the canvas on startup. When provided, each IRI is added
   * as an element and its data (labels, types, properties) and links are resolved from the
   * SPARQL provider, then the workspace lays them out. Note that when using this seed method reactodia will request data
   * from the connected sparql endpoint for both elements and links, so if the resources are not in the DB, then this approach will not work.
   * (e.g. in the case of a construct query)
   */
  seedIris?: string[];

  /**
   * Pre-resolved triples (source, rawPredicate, target) to place on the canvas on startup. Date for the links is provided
   * here, so reactodia will not request data for them. Data for nodes will be requested based on the IRIs of the source
   * and target of the links. This is useful for visualizing the result of a CONSTRUCT query, whose relationships are
   * computed and not persisted in the repository
   */
  seedGraph?: Triple[];

  /**
   * A partial UI configuration, merged over the default UI configuration. JSON-serializable.
   */
  ui?: UiConfig;

  /**
   * The local storage key the diagram is persisted under. Read once, on mount. Defaults to `diagram.state`.
   */
  storageKey?: string;

  /**
   * Consulted before importing a diagram file replaces a non-empty diagram. The import waits for the returned
   * value: `true` proceeds with the replacement, `false` cancels it and keeps the current diagram unchanged.
   * Not consulted when the canvas is empty. When omitted, replacements proceed without confirmation. Read once, on mount.
   */
  confirmGraphReplace?: ConfirmGraphReplace;
}
