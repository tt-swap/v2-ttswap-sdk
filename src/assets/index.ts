import {
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  keccak256,
  maxUint256,
  type Address,
  type PublicClient,
} from "viem";
import {
  ETH_ADDRESS,
  isConfiguredAddress,
  isNativeEthAddress,
  marketAbi,
  multiTokenAbi,
  type PreparedTransaction,
} from "../core/contracts";
import { TTSwapError } from "../core/errors";

export interface GoodKey {
  version: number;
  ercType: number;
  contractAddress: Address;
  uid: bigint;
}

export interface AssetSpec {
  address: Address;
  ercType?: number;
  version?: number;
  uid?: bigint;
  isNative?: boolean;
  kind?: "token" | "value";
  symbol?: string;
}

export function goodIdFor(key: GoodKey): bigint {
  if (
    !isConfiguredAddress(key.contractAddress) ||
    ![1, 2, 3].includes(key.ercType) ||
    !Number.isInteger(key.version) ||
    key.version < 0 ||
    key.version > 255 ||
    key.uid < 0n ||
    key.uid >= 1n << 256n
  ) {
    throw new TTSwapError("INVALID_ASSET", "Invalid GoodKey specification", {
      contractAddress: key.contractAddress,
      ercType: key.ercType,
      version: key.version,
    });
  }
  const packed = BigInt(key.contractAddress) | (BigInt(key.version) << 160n);
  return key.ercType === 1 || isNativeEthAddress(key.contractAddress)
    ? packed
    : BigInt(
        keccak256(
          encodeAbiParameters(
            [{ type: "uint256" }, { type: "uint256" }],
            [packed, key.uid],
          ),
        ),
      );
}

export function assetGoodId(asset: AssetSpec): bigint {
  if (asset.kind === "value") return 0n;
  const ercType = asset.ercType ?? 1;
  if ((ercType === 2 || ercType === 3) && asset.uid === undefined) {
    throw new TTSwapError("INVALID_ASSET", "Multi-token asset requires explicit uid");
  }
  return goodIdFor({
    version: asset.version ?? 0,
    ercType,
    contractAddress: asset.isNative ? ETH_ADDRESS : asset.address,
    uid: asset.uid ?? 0n,
  });
}

export async function readAssetBalance(
  client: PublicClient,
  asset: AssetSpec,
  owner: Address,
  marketAddress?: Address,
  blockNumber?: bigint,
): Promise<bigint> {
  if (asset.kind === "value") {
    if (!isConfiguredAddress(marketAddress)) {
      throw new TTSwapError("INVALID_CONFIG", "marketAddress is required to read Value balance");
    }
    return client.readContract({
      address: marketAddress,
      abi: marketAbi,
      functionName: "balanceOf",
      args: [owner, 0n],
      blockNumber,
    });
  }
  const ercType = asset.ercType ?? 1;
  if (ercType === 1 && (asset.isNative || isNativeEthAddress(asset.address))) {
    return client.getBalance({ address: owner, blockNumber });
  }
  if (ercType === 1) {
    return client.readContract({
      address: asset.address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
      blockNumber,
    });
  }
  return client.readContract({
    address: asset.address,
    abi: multiTokenAbi,
    functionName: "balanceOf",
    args: [owner, asset.uid!],
    blockNumber,
  });
}

export async function readAssetAllowance(
  client: PublicClient,
  asset: AssetSpec,
  owner: Address,
  spender: Address,
  blockNumber?: bigint,
): Promise<bigint> {
  const ercType = asset.ercType ?? 1;
  if (asset.kind === "value" || (ercType === 1 && (asset.isNative || isNativeEthAddress(asset.address)))) {
    return maxUint256;
  }
  if (ercType === 2) {
    const approved = await client.readContract({
      address: asset.address,
      abi: multiTokenAbi,
      functionName: "isApprovedForAll",
      args: [owner, spender],
      blockNumber,
    });
    return approved ? maxUint256 : 0n;
  }
  if (ercType === 3) {
    const [operator, allowance] = await Promise.all([
      client.readContract({
        address: asset.address,
        abi: multiTokenAbi,
        functionName: "isOperator",
        args: [owner, spender],
        blockNumber,
      }),
      client.readContract({
        address: asset.address,
        abi: multiTokenAbi,
        functionName: "allowance",
        args: [owner, spender, asset.uid!],
        blockNumber,
      }),
    ]);
    return operator ? maxUint256 : allowance;
  }
  return client.readContract({
    address: asset.address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, spender],
    blockNumber,
  });
}

export async function readMarketOperator(
  client: PublicClient,
  marketAddress: Address,
  owner: Address,
  operator: Address,
  blockNumber?: bigint,
): Promise<boolean> {
  return client.readContract({
    address: marketAddress,
    abi: marketAbi,
    functionName: "isOperator",
    args: [owner, operator],
    blockNumber,
  });
}

export function buildApprovalTx(
  asset: AssetSpec,
  spender: Address,
  amount: bigint,
  maxApproval = false,
): PreparedTransaction | null {
  const ercType = asset.ercType ?? 1;
  if (asset.kind === "value" || (ercType === 1 && (asset.isNative || isNativeEthAddress(asset.address)))) {
    return null;
  }
  if (ercType === 2) {
    return {
      to: asset.address,
      data: encodeFunctionData({
        abi: multiTokenAbi,
        functionName: "setApprovalForAll",
        args: [spender, true],
      }),
      value: 0n,
    };
  }
  const approvalAmount = maxApproval ? maxUint256 : amount;
  if (ercType === 3) {
    return {
      to: asset.address,
      data: encodeFunctionData({
        abi: multiTokenAbi,
        functionName: "approve",
        args: [spender, asset.uid!, approvalAmount],
      }),
      value: 0n,
    };
  }
  return {
    to: asset.address,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, approvalAmount],
    }),
    value: 0n,
  };
}

export function buildMarketOperatorTx(
  marketAddress: Address,
  operator: Address,
  approved = true,
): PreparedTransaction {
  return {
    to: marketAddress,
    data: encodeFunctionData({
      abi: marketAbi,
      functionName: "setOperator",
      args: [operator, approved],
    }),
    value: 0n,
  };
}

const CHAIN_ASSET_SLUGS: Record<number, string> = {
  1: "ethereum",
  10: "optimism",
  56: "smartchain",
  137: "polygon",
  8453: "base",
  42161: "arbitrum",
  43114: "avalanchec",
  11155111: "sepolia",
};

const GLOBAL_SYMBOL_SLUGS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  XRP: "ripple",
  BNB: "smartchain",
  SOL: "solana",
  DOGE: "doge",
  ADA: "cardano",
  TRX: "tron",
  AVAX: "avalanchec",
  SUI: "sui",
  TON: "ton",
  XLM: "stellar",
  HBAR: "hedera",
  DOT: "polkadot",
  BCH: "bitcoincash",
  LTC: "litecoin",
};

export interface TokenIconInput {
  symbol: string;
  address?: string;
  chainId: number;
  ercType?: number;
  uid?: string | bigint;
  kind?: "token" | "value";
}

function parseTokenUid(uid: string | bigint | undefined): string | undefined {
  if (typeof uid === "bigint") return uid >= 0n ? uid.toString() : undefined;
  if (typeof uid !== "string") return undefined;
  const trimmed = uid.trim();
  if (!/^(?:\d+|0x[0-9a-fA-F]+)$/.test(trimmed)) return undefined;
  return BigInt(trimmed).toString();
}

/** Ordered remote logo URLs matching `assets.<domain>/assets/{ttswap/blockchains,blockchains}/...`. */
export function remoteTokenIconUrls(
  asset: TokenIconInput,
  assetsDomain = "ttswap.io",
  defaultChainId = 11155111,
): string[] {
  if (!assetsDomain || asset.kind === "value") return [];
  const slug = CHAIN_ASSET_SLUGS[asset.chainId];
  const base = `//assets.${assetsDomain}/assets`;
  const urls: string[] = [];
  const push = (url: string) => {
    if (!urls.includes(url)) urls.push(url);
  };

  const isErc20 = (asset.ercType ?? 1) === 1 && String(asset.uid ?? 0) === "0";
  if (slug && asset.address) {
    let path: string | undefined;
    if (isErc20 && isNativeEthAddress(asset.address)) {
      path = `${slug}/info/logo.png`;
    } else {
      const trimmed = asset.address.trim();
      if (/^0x[0-9a-fA-F]{40}$/.test(trimmed) && !/^0x0{40}$/.test(trimmed)) {
        const checksum = getAddress(trimmed);
        if (isErc20) {
          path = `${slug}/assets/${checksum}/logo.png`;
        } else {
          const uidStr = parseTokenUid(asset.uid);
          if (uidStr !== undefined) path = `${slug}/assets/${checksum}/${uidStr}/logo.png`;
        }
      }
    }
    if (path) {
      push(`${base}/ttswap/blockchains/${path}`);
      push(`${base}/blockchains/${path}`);
    }
  }

  const sym = asset.symbol.trim().toUpperCase();
  if (/^[A-Z0-9._-]{1,24}$/.test(sym)) {
    const fallbackSlug = slug ?? CHAIN_ASSET_SLUGS[defaultChainId];
    if (fallbackSlug) {
      push(`${base}/ttswap/blockchains/${fallbackSlug}/assets/${sym}/logo.png`);
    }
    const globalSlug = GLOBAL_SYMBOL_SLUGS[sym];
    if (globalSlug) {
      push(`${base}/ttswap/blockchains/${globalSlug}/info/logo.png`);
      push(`${base}/blockchains/${globalSlug}/info/logo.png`);
    }
  }

  return urls;
}
