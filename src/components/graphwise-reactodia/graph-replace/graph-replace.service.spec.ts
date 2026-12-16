import type {DataDiagramModel} from '@reactodia/workspace';
import {GraphReplaceService} from './graph-replace.service';

/** Creates a model mock whose diagram has the given number of elements. */
function modelWithElements(count: number): DataDiagramModel {
  return {elements: Array.from({length: count}, (_, index) => ({id: `e${index}`}))} as unknown as DataDiagramModel;
}

describe('GraphReplaceService', () => {
  it('allows the replacement when no confirmation is set', async () => {
    const service = new GraphReplaceService();

    await expect(service.canReplace(modelWithElements(2))).resolves.toBe(true);
  });

  it('does not ask the host when the diagram is empty', async () => {
    const service = new GraphReplaceService();
    const confirm = jest.fn(() => false);
    service.setConfirmGraphReplace(confirm);

    await expect(service.canReplace(modelWithElements(0))).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks the host with the element count of a non-empty diagram', async () => {
    const service = new GraphReplaceService();
    const confirm = jest.fn(() => true);
    service.setConfirmGraphReplace(confirm);

    await service.canReplace(modelWithElements(3));

    expect(confirm).toHaveBeenCalledWith({elementCount: 3});
  });

  it('allows the replacement when the host confirms it', async () => {
    const service = new GraphReplaceService();
    service.setConfirmGraphReplace(() => true);

    await expect(service.canReplace(modelWithElements(1))).resolves.toBe(true);
  });

  it('cancels the replacement when the host declines it', async () => {
    const service = new GraphReplaceService();
    service.setConfirmGraphReplace(() => false);

    await expect(service.canReplace(modelWithElements(1))).resolves.toBe(false);
  });

  it('waits for an asynchronous host decision', async () => {
    const service = new GraphReplaceService();
    service.setConfirmGraphReplace(() => Promise.resolve(false));

    await expect(service.canReplace(modelWithElements(1))).resolves.toBe(false);
  });

  it('stops asking the host once the confirmation is removed', async () => {
    const service = new GraphReplaceService();
    const confirm = jest.fn(() => false);
    service.setConfirmGraphReplace(confirm);
    service.setConfirmGraphReplace(undefined);

    await expect(service.canReplace(modelWithElements(1))).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});
