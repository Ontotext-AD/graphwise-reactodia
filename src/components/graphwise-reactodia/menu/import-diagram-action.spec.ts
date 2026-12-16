import type {ReactElement} from 'react';
import type {DataDiagramModel} from '@reactodia/workspace';

// The fork is ESM-only and cannot be loaded by jest; the stub only provides what the action calls.
const mockWorkspace = {model: undefined as unknown as DataDiagramModel};

jest.mock('@reactodia/workspace', () => ({
  ToolbarActionOpen: () => null,
  useWorkspace: () => mockWorkspace,
  useTranslation: () => ({text: (key: string) => key})
}), {virtual: true});

import {ImportDiagramAction} from './import-diagram-action';
import {DiagramFileService} from '../services/diagram-file/diagram-file.service';
import {DiagramService} from '../services/diagram/diagram.service';
import {ErrorService} from '../services/error/error.service';
import {GraphReplaceService} from '../graph-replace/graph-replace.service';
import {ServiceProvider} from '../providers/service/service.provider';
import {ErrorCode} from '../models/error/error-code';

function mockFile(content: string): File {
  return {name: 'diagram.json', text: () => Promise.resolve(content)} as unknown as File;
}

describe('ImportDiagramAction', () => {
  const diagram = {'@type': 'Diagram', layoutData: {elements: [], links: []}};
  const dataProvider = {id: 'data-provider'};
  const locale = {id: 'locale'};
  let graphReplaceService: GraphReplaceService;
  let diagramService: {importDiagram: jest.Mock};
  let errorService: {report: jest.Mock};

  beforeEach(() => {
    graphReplaceService = new GraphReplaceService();
    diagramService = {importDiagram: jest.fn(() => Promise.resolve())};
    errorService = {report: jest.fn()};
    mockWorkspace.model = {elements: [{id: 'e1'}], dataProvider, locale} as unknown as DataDiagramModel;

    const services = new Map<unknown, unknown>([
      [DiagramFileService, new DiagramFileService()],
      [GraphReplaceService, graphReplaceService],
      [DiagramService, diagramService],
      [ErrorService, errorService]
    ]);
    jest.spyOn(ServiceProvider, 'get').mockImplementation((type) => services.get(type) as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Selects the file in the toolbar's open control, as the user does, and waits until the import settles. */
  async function selectFile(content: string): Promise<void> {
    const action = ImportDiagramAction() as ReactElement<{onSelect: (file: File) => void}>;
    action.props.onSelect(mockFile(content));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  test('does not import when the host cancels the replacement of a non-empty diagram', async () => {
    // Given a host that declines to replace the current diagram
    const confirm = jest.fn(() => false);
    graphReplaceService.setConfirmGraphReplace(confirm);

    // When a diagram file is selected
    await selectFile(JSON.stringify(diagram));

    // Then the host is asked about the one element that would be replaced
    expect(confirm).toHaveBeenCalledWith({elementCount: 1});

    // And nothing is imported, nor reported as an error
    expect(diagramService.importDiagram).not.toHaveBeenCalled();
    expect(errorService.report).not.toHaveBeenCalled();
  });

  test('imports the file when the host confirms the replacement', async () => {
    // Given a host that confirms the replacement
    graphReplaceService.setConfirmGraphReplace(() => true);

    // When a diagram file is selected
    await selectFile(JSON.stringify(diagram));

    // Then the diagram is imported into the current model
    expect(diagramService.importDiagram).toHaveBeenCalledWith(mockWorkspace.model, dataProvider, locale, diagram);
    expect(errorService.report).not.toHaveBeenCalled();
  });

  test('imports without asking the host when the canvas is empty', async () => {
    // Given an empty canvas and a host that would decline any replacement
    mockWorkspace.model = {elements: [], dataProvider, locale} as unknown as DataDiagramModel;
    const confirm = jest.fn(() => false);
    graphReplaceService.setConfirmGraphReplace(confirm);

    // When a diagram file is selected
    await selectFile(JSON.stringify(diagram));

    // Then the host is not asked, and the diagram is imported
    expect(confirm).not.toHaveBeenCalled();
    expect(diagramService.importDiagram).toHaveBeenCalledWith(mockWorkspace.model, dataProvider, locale, diagram);
  });

  test('reports a file that is not a diagram without asking the host', async () => {
    // Given a host that confirms replacements, and a file that is not a serialized diagram
    const confirm = jest.fn(() => true);
    graphReplaceService.setConfirmGraphReplace(confirm);

    // When the file is selected
    await selectFile('{"not": "a diagram"}');

    // Then the file is reported as an import error, and the host is not asked
    expect(confirm).not.toHaveBeenCalled();
    expect(diagramService.importDiagram).not.toHaveBeenCalled();
    expect(errorService.report).toHaveBeenCalledWith(ErrorCode.DIAGRAM_IMPORT, expect.any(Error));
  });
});
