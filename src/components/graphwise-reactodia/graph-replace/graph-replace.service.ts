import type {DataDiagramModel} from '@reactodia/workspace';
import {ConfirmGraphReplace} from '../models/graph-replace/confirm-graph-replace';

/**
 * Service which gates operations replacing a non-empty diagram behind the host's confirmation.
 */
export class GraphReplaceService {
  private confirmGraphReplace?: ConfirmGraphReplace;

  /**
   * Sets the host callback consulted before a non-empty diagram is replaced.
   *
   * @param confirm The callback, or `undefined` to proceed without confirmation.
   */
  setConfirmGraphReplace(confirm: ConfirmGraphReplace | undefined): void {
    this.confirmGraphReplace = confirm;
  }

  /**
   * Checks whether the current diagram may be replaced. An empty diagram is replaced without asking the host.
   *
   * @param model The diagram model whose content is about to be replaced.
   * @returns `true` if the replacement may proceed, `false` if the host cancelled it.
   */
  async canReplace(model: DataDiagramModel): Promise<boolean> {
    const elementCount = model.elements.length;
    if (elementCount === 0 || !this.confirmGraphReplace) {
      return true;
    }
    return this.confirmGraphReplace({elementCount});
  }
}
