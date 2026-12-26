# @ttswap/v2-sdk

无框架依赖的 **TTSwap V2** TypeScript SDK（仅 peer 依赖 `viem`），适用于聚合器、钱包、交易机器人及任意 Web/Node.js 项目。支持全量 Tree-shaking（6 个独立子入口 + 主入口）。

## 安装

```bash
npm install @ttswap/v2-sdk viem
```

## 10 行代码快速发起一笔 Swap

```ts
import { createTTSwapClient, NATIVE_ETH_ASSET } from "@ttswap/v2-sdk";

const ttswap = createTTSwapClient({
  chainId: 11155111, // Sepolia
  // 合作方可传入自己部署的 Gateway 合约地址以获得 10% 网关分佣
  // contracts: { gateway: "0xYourCustomGateway" },
});

const wbtc = { address: "0x2b944f8E2383E94668D008F76A4611B0541fb155" as const };

// 1. 链上 Previewer 报价
const quote = await ttswap.quoteSwap({
  tokenIn: NATIVE_ETH_ASSET,
  tokenOut: wbtc,
  amountIn: 100_000_000_000_000_000n, // 0.1 ETH
  slippageBps: 50, // 0.5%
});

// 2. 构造标准交易对象 { to, data, value }，可用 viem / ethers / wagmi / Safe 任意发送
const tx = ttswap.buildSwapTx({
  tokenIn: quote.tokenIn,
  tokenOut: quote.tokenOut,
  amountIn: quote.amountIn,
  minAmountOut: quote.minAmountOut,
});
```

## 6 个按需导入子模块（Tree-shaking）

| 子入口 | 用途 |
| :--- | :--- |
| `@ttswap/v2-sdk/core` | 多链合约地址、ABI、`ETH_ADDRESS`、14 个零 Selector 紧凑 Calldata 编解码器、`TTSwapError` |
| `@ttswap/v2-sdk/math` | Tier 对齐、滑点保护、六方平级分佣拆分（70/2/10/8/8/2）、`proofKey` 编解码 |
| `@ttswap/v2-sdk/assets` | `goodIdFor / assetGoodId`、ETH/ERC-20/ERC-1155/ERC-6909 余额与授权、多链图标 URL 解析 |
| `@ttswap/v2-sdk/swap` | `quoteSwap`、`buildSwapTx`（自动优先零 Selector 紧凑 Calldata） |
| `@ttswap/v2-sdk/liquidity` | `quoteInvest`、`buildInvestTx`、`quoteDivest`、`buildDivestTx`、`readPendingProofFees` |
| `@ttswap/v2-sdk/data` | `createIndexerClient`、`createOpenpriceClient`（零外部 GraphQL 依赖） |

## 开发与测试

```bash
npm run typecheck
npm run build
npm test
```
