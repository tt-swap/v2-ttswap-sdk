import {
  encodeFunctionData,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import {
  ETH_ADDRESS,
  gatewayAbi,
  isConfiguredAddress,
  isNativeEthAddress,
  previewerAbi,
  type ContractAddresses,
  type PreparedTransaction,
} from "../core/contracts";
import { TTSwapError } from "../core/errors";
import {
  compactTokenAddress,
  encodeCompactBuyWithValueReceipt,
  encodeCompactSellForValueReceipt,
  encodeCompactSwap,
  encodeCompactSwapTo,
} from "../core/gatewayCodec";
import { assetGoodId, type AssetSpec } from "../assets/index";
import { applySlippageMin, MAX_INTERNAL } from "../math/index";

export type SwapRoute = "buyValueReceipt" | "sellValueReceipt" | "tokenSwap";

export function resolveSwapRoute(tokenIn: AssetSpec, tokenOut: AssetSpec): SwapRoute {
  if (tokenIn.kind === "value" && tokenOut.kind === "value") {
    throw new TTSwapError("INVALID_SWAP_PAIR", "tokenIn and tokenOut cannot both be Value");
  }
  if (tokenIn.kind === "value") return "buyValueReceipt";
  if (tokenOut.kind === "value") return "sellValueReceipt";
  return "tokenSwap";
}

export interface QuoteSwapParams {
  tokenIn: AssetSpec;
  tokenOut: AssetSpec;
  amountIn: bigint;
  slippageBps?: number;
  maxCross?: number;
  trader?: Address;
  blockNumber?: bigint;
}

export interface SwapQuoteResult {
  route: SwapRoute;
  tokenIn: AssetSpec;
  tokenOut: AssetSpec;
  amountIn: bigint;
  amountOut: bigint;
  minAmountOut: bigint;
  feeIn: bigint;
  feeOut: bigint;
  gasEstimate: bigint;
  slippageBps: number;
}

export async function quoteSwap(
  client: PublicClient,
  contracts: Pick<ContractAddresses, "previewer">,
  params: QuoteSwapParams,
): Promise<SwapQuoteResult> {
  if (!isConfiguredAddress(contracts.previewer)) {
    throw new TTSwapError("INVALID_CONFIG", "previewer address is not configured");
  }
  if (params.amountIn <= 0n) {
    throw new TTSwapError("INVALID_AMOUNT", "amountIn must be positive");
  }

  const route = resolveSwapRoute(params.tokenIn, params.tokenOut);
  const maxCross = params.maxCross ?? 10;
  const trader = params.trader ?? zeroAddress;
  const slippageBps = params.slippageBps ?? 50;

  if (route === "sellValueReceipt") {
    const [valueOut, feeQ, gasEstimate] = await client.readContract({
      address: contracts.previewer,
      abi: previewerAbi,
      functionName: "previewSell",
      args: [assetGoodId(params.tokenIn), params.amountIn, maxCross, 0n, trader],
      blockNumber: params.blockNumber,
    });
    return {
      route,
      tokenIn: params.tokenIn,
      tokenOut: params.tokenOut,
      amountIn: params.amountIn,
      amountOut: valueOut,
      minAmountOut: applySlippageMin(valueOut, slippageBps),
      feeIn: feeQ,
      feeOut: 0n,
      gasEstimate,
      slippageBps,
    };
  }

  if (route === "buyValueReceipt") {
    if (params.amountIn > MAX_INTERNAL) {
      throw new TTSwapError("INVALID_AMOUNT", "Value amountIn exceeds uint64 max");
    }
    const [quantityOut, feeQ, , gasEstimate] = await client.readContract({
      address: contracts.previewer,
      abi: previewerAbi,
      functionName: "previewBuy",
      args: [assetGoodId(params.tokenOut), params.amountIn, maxCross, 0n, trader],
      blockNumber: params.blockNumber,
    });
    return {
      route,
      tokenIn: params.tokenIn,
      tokenOut: params.tokenOut,
      amountIn: params.amountIn,
      amountOut: quantityOut,
      minAmountOut: applySlippageMin(quantityOut, slippageBps),
      feeIn: 0n,
      feeOut: feeQ,
      gasEstimate,
      slippageBps,
    };
  }

  const [amountOut, feeIn, feeOut, , , , , gasEstimate] = await client.readContract({
    address: contracts.previewer,
    abi: previewerAbi,
    functionName: "_previewSwap",
    args: [assetGoodId(params.tokenIn), assetGoodId(params.tokenOut), params.amountIn, maxCross, 0n, trader],
    blockNumber: params.blockNumber,
  });

  return {
    route,
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountIn: params.amountIn,
    amountOut,
    minAmountOut: applySlippageMin(amountOut, slippageBps),
    feeIn,
    feeOut,
    gasEstimate,
    slippageBps,
  };
}

export interface BuildSwapTxParams {
  tokenIn: AssetSpec;
  tokenOut: AssetSpec;
  amountIn: bigint;
  minAmountOut: bigint;
  recipient?: Address;
  preferCompact?: boolean;
}

export function buildSwapTx(
  contracts: Pick<ContractAddresses, "gateway">,
  params: BuildSwapTxParams,
): PreparedTransaction {
  if (!isConfiguredAddress(contracts.gateway)) {
    throw new TTSwapError("INVALID_CONFIG", "gateway address is not configured");
  }
  if (params.amountIn <= 0n || params.minAmountOut < 0n) {
    throw new TTSwapError("INVALID_AMOUNT", "Invalid swap amount or minAmountOut");
  }

  const route = resolveSwapRoute(params.tokenIn, params.tokenOut);
  const preferCompact = params.preferCompact ?? true;
  const isNativeIn =
    params.tokenIn.kind !== "value" &&
    (params.tokenIn.ercType ?? 1) === 1 &&
    Boolean(params.tokenIn.isNative || isNativeEthAddress(params.tokenIn.address));
  const value = isNativeIn ? params.amountIn : 0n;

  if (route === "sellValueReceipt") {
    if (params.minAmountOut > MAX_INTERNAL) {
      throw new TTSwapError("INVALID_AMOUNT", "minValOut exceeds uint64 max");
    }
    if (preferCompact) {
      const compactAddr = compactTokenAddress(params.tokenIn);
      const compactData = compactAddr
        ? encodeCompactSellForValueReceipt(compactAddr, params.amountIn, params.minAmountOut)
        : null;
      if (compactData) return { to: contracts.gateway, data: compactData, value };
    }
    return {
      to: contracts.gateway,
      data: encodeFunctionData({
        abi: gatewayAbi,
        functionName: "sellForValueReceipt",
        args: [assetGoodId(params.tokenIn), params.amountIn, params.minAmountOut],
      }),
      value,
    };
  }

  if (route === "buyValueReceipt") {
    if (params.amountIn > MAX_INTERNAL) {
      throw new TTSwapError("INVALID_AMOUNT", "valueIn exceeds uint64 max");
    }
    if (preferCompact) {
      const compactAddr = compactTokenAddress(params.tokenOut);
      const compactData = compactAddr
        ? encodeCompactBuyWithValueReceipt(compactAddr, params.amountIn, params.minAmountOut)
        : null;
      if (compactData) return { to: contracts.gateway, data: compactData, value: 0n };
    }
    return {
      to: contracts.gateway,
      data: encodeFunctionData({
        abi: gatewayAbi,
        functionName: "buyWithValueReceipt",
        args: [assetGoodId(params.tokenOut), params.amountIn, params.minAmountOut],
      }),
      value: 0n,
    };
  }

  if (preferCompact) {
    const inAddr = compactTokenAddress(params.tokenIn);
    const outAddr = compactTokenAddress(params.tokenOut);
    if (inAddr && outAddr) {
      const compactData = params.recipient
        ? encodeCompactSwapTo(inAddr, outAddr, params.amountIn, params.minAmountOut, params.recipient)
        : encodeCompactSwap(inAddr, outAddr, params.amountIn, params.minAmountOut);
      if (compactData) return { to: contracts.gateway, data: compactData, value };
    }
  }

  return {
    to: contracts.gateway,
    data: encodeFunctionData({
      abi: gatewayAbi,
      functionName: "swap",
      args: [assetGoodId(params.tokenIn), assetGoodId(params.tokenOut), params.amountIn, params.minAmountOut],
    }),
    value,
  };
}

/** Helper to construct a native ETH AssetSpec. */
export const NATIVE_ETH_ASSET: AssetSpec = {
  address: ETH_ADDRESS,
  ercType: 1,
  version: 0,
  uid: 0n,
  isNative: true,
  symbol: "ETH",
};
