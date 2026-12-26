export type TTSwapErrorCode =
  | "INVALID_CONFIG"
  | "INVALID_ADDRESS"
  | "INVALID_ASSET"
  | "INVALID_AMOUNT"
  | "INVALID_SLIPPAGE"
  | "INVALID_RANGE"
  | "INVALID_SWAP_PAIR"
  | "QUOTE_UNAVAILABLE"
  | "ENDPOINT_NOT_CONFIGURED"
  | "REQUEST_FAILED";

export class TTSwapError extends Error {
  readonly code: TTSwapErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: TTSwapErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "TTSwapError";
    this.code = code;
    this.details = details;
  }
}
