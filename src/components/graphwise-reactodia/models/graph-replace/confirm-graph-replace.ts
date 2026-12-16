/**
 * Describes an operation which is about to replace a non-empty diagram.
 */
export interface GraphReplaceRequest {
  /**
   * The number of elements on the diagram which would be replaced. Always positive, since the host
   * is only asked about a non-empty diagram.
   */
  readonly elementCount: number;
}

/**
 * Asks the host whether an operation replacing a non-empty diagram may proceed. The operation waits
 * for the returned value, so the host can show a confirmation dialog.
 *
 * @returns `true` to proceed with the replacement, or `false` to cancel it, keeping the current diagram unchanged.
 */
export type ConfirmGraphReplace = (request: GraphReplaceRequest) => boolean | Promise<boolean>;
