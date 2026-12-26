import test from "node:test";
import assert from "node:assert/strict";
import { size } from "viem";
import {
  CHAIN_DEPLOYMENTS,
  ETH_ADDRESS,
  GATEWAY_OP,
  TTSwapError,
  encodeCompactSwap,
  resolveContracts,
} from "../dist/core/index.js";
import {
  DEFAULT_COMMISSION,
  alignTier,
  allocateFee,
  applySlippageMin,
  decodeProofKey,
  encodeProofKey,
  isTierAligned,
} from "../dist/math/index.js";
import {
  assetGoodId,
  buildApprovalTx,
  remoteTokenIconUrls,
} from "../dist/assets/index.js";
import { NATIVE_ETH_ASSET, buildSwapTx, resolveSwapRoute } from "../dist/swap/index.js";
import { buildDivestTx, buildInvestTx } from "../dist/liquidity/index.js";
import { createIndexerClient, createOpenpriceClient } from "../dist/data/index.js";
import { createTTSwapClient } from "../dist/index.js";

const WBTC = { address: "0x2b944f8E2383E94668D008F76A4611B0541fb155" };
const USDT = { address: "0xa2f59bdb96793cDd1a88d808b301f10ecF6eFD48" };
const SEPOLIA_CONTRACTS = CHAIN_DEPLOYMENTS[11155111].contracts;

test("core: resolveContracts & compact calldata encoding", () => {
  const c = resolveContracts(11155111);
  assert.equal(c.gateway, SEPOLIA_CONTRACTS.gateway);
  assert.throws(() => resolveContracts(1), TTSwapError);

  const compact = encodeCompactSwap(ETH_ADDRESS, WBTC.address, 1000n, 900n);
  assert.ok(compact);
  assert.equal(size(compact), 73);
  assert.equal(compact.slice(0, 4), `0x0${GATEWAY_OP.SWAP}`);
});

test("math: flat 6-way commission, tier alignment, slippage, and proofKey roundtrip", () => {
  const withoutRef = allocateFee(DEFAULT_COMMISSION, 1000n, false);
  assert.deepEqual(withoutRef, {
    lpShare: 700n,
    opShare: 20n,
    gateShare: 180n,
    referShare: 0n,
    platformShare: 100n,
  });

  const withRef = allocateFee(DEFAULT_COMMISSION, 1000n, true);
  assert.deepEqual(withRef, {
    lpShare: 780n,
    opShare: 20n,
    gateShare: 100n,
    referShare: 80n,
    platformShare: 20n,
  });

  assert.equal(isTierAligned(256, 16), true);
  assert.equal(alignTier(25, 16, "floor"), 16);
  assert.equal(applySlippageMin(10000n, 50), 9950n);

  const owner = "0x1111111111111111111111111111111111111111";
  const key = encodeProofKey(owner, -256, 512, true);
  const decoded = decodeProofKey(key);
  assert.deepEqual(decoded, { owner, floor: -256, ceiling: 512, isDebt: true });
});

test("assets: goodId encoding, approval tx, and multi-chain + symbol icon fallback", () => {
  assert.equal(assetGoodId(WBTC), BigInt(WBTC.address));
  assert.equal(assetGoodId({ address: WBTC.address, kind: "value" }), 0n);
  assert.equal(buildApprovalTx(NATIVE_ETH_ASSET, SEPOLIA_CONTRACTS.gateway, 100n), null);

  const erc20Approve = buildApprovalTx(WBTC, SEPOLIA_CONTRACTS.gateway, 1000n);
  assert.ok(erc20Approve && erc20Approve.to === WBTC.address && erc20Approve.value === 0n);

  assert.deepEqual(
    remoteTokenIconUrls({ symbol: "SOL", address: "SOL", chainId: 0 }, "ttswap.io", 11155111),
    [
      "//assets.ttswap.io/assets/ttswap/blockchains/sepolia/assets/SOL/logo.png",
      "//assets.ttswap.io/assets/ttswap/blockchains/solana/info/logo.png",
      "//assets.ttswap.io/assets/blockchains/solana/info/logo.png",
    ],
  );
});

test("swap: buildSwapTx prefers compact calldata and handles native ETH value", () => {
  assert.equal(resolveSwapRoute(NATIVE_ETH_ASSET, WBTC), "tokenSwap");
  const tx = buildSwapTx(SEPOLIA_CONTRACTS, {
    tokenIn: NATIVE_ETH_ASSET,
    tokenOut: WBTC,
    amountIn: 500n,
    minAmountOut: 400n,
  });
  assert.equal(tx.to, SEPOLIA_CONTRACTS.gateway);
  assert.equal(tx.value, 500n);
  assert.equal(size(tx.data), 73);

  const stdTx = buildSwapTx(SEPOLIA_CONTRACTS, {
    tokenIn: WBTC,
    tokenOut: USDT,
    amountIn: 500n,
    minAmountOut: 400n,
    preferCompact: false,
  });
  assert.equal(stdTx.value, 0n);
  assert.ok(size(stdTx.data) > 73);
});

test("liquidity: buildInvestTx and buildDivestTx produce valid transactions", () => {
  const investTx = buildInvestTx(SEPOLIA_CONTRACTS, {
    asset: WBTC,
    floor: -256,
    ceiling: 256,
    quantityMax: 1000n,
    budgetAsset: USDT,
    budgetAmount: 5000n,
    minShare: 100n,
    deadline: 1800000000n,
  });
  assert.equal(investTx.to, SEPOLIA_CONTRACTS.gateway);
  assert.equal(investTx.value, 0n);

  const divestTx = buildDivestTx(SEPOLIA_CONTRACTS, {
    asset: WBTC,
    floor: -256,
    ceiling: 256,
    burnShare: 50n,
    minQuantity: 10n,
    deadline: 1800000000n,
  });
  assert.equal(divestTx.to, SEPOLIA_CONTRACTS.gateway);
  assert.equal(size(divestTx.data), 63);
});

test("data: createIndexerClient & createOpenpriceClient use custom fetchFn cleanly", async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ data: { goodStates: [{ id: "1", tokensymbol: "WBTC" }], tokens: [{ tokenName: "BTC" }] } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  const indexer = createIndexerClient({ endpoint: "https://mock/indexer", fetchFn: mockFetch });
  const goods = await indexer.listGoods(10, 0);
  assert.equal(goods[0].tokensymbol, "WBTC");

  const openprice = createOpenpriceClient({ endpoint: "https://mock/openprice", fetchFn: mockFetch });
  const tokens = await openprice.listTokens(11155111);
  assert.equal(tokens[0].tokenName, "BTC");

  const client = createTTSwapClient({ chainId: 11155111, assetsDomain: "tt-swap.com" });
  assert.equal(client.contracts.gateway, SEPOLIA_CONTRACTS.gateway);
});
