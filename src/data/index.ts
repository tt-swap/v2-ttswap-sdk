import { TTSwapError } from "../core/errors";

export interface GraphQLClientOptions {
  endpoint: string;
  fetchFn?: typeof fetch;
  headers?: Record<string, string>;
}

async function graphqlRequest<T>(
  options: GraphQLClientOptions,
  query: string,
  variables?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  if (!options.endpoint) {
    throw new TTSwapError("ENDPOINT_NOT_CONFIGURED", "GraphQL endpoint is not configured");
  }
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const response = await fetchImpl(options.endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", ...options.headers },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  if (!response.ok) {
    throw new TTSwapError("REQUEST_FAILED", `GraphQL request failed with HTTP ${response.status}`, {
      status: response.status,
      endpoint: options.endpoint,
    });
  }
  const json = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (json.errors?.length) {
    throw new TTSwapError("REQUEST_FAILED", json.errors[0]?.message ?? "GraphQL execution error", {
      errors: json.errors,
    });
  }
  if (json.data === undefined) {
    throw new TTSwapError("REQUEST_FAILED", "GraphQL response missing data");
  }
  return json.data;
}

export interface IndexedGood {
  id: string;
  erc20Address: string;
  tokensymbol: string;
  tokenname: string;
  tokendecimals: string;
  ercType: number;
  uid: string;
  isvaluegood: boolean;
  activeValue: string;
  activeQ: string;
  currentTier: number;
  zoneSize: string;
}

export function createIndexerClient(options: GraphQLClientOptions) {
  return {
    query: <T>(query: string, variables?: Record<string, unknown>, signal?: AbortSignal) =>
      graphqlRequest<T>(options, query, variables, signal),

    async listGoods(first = 100, skip = 0, signal?: AbortSignal): Promise<IndexedGood[]> {
      const data = await graphqlRequest<{ goodStates: IndexedGood[] }>(
        options,
        `query ListGoods($first: Int!, $skip: Int!) {
          goodStates(first: $first, skip: $skip, orderBy: goodseq, orderDirection: asc) {
            id erc20Address tokensymbol tokenname tokendecimals ercType uid
            isvaluegood activeValue activeQ currentTier zoneSize
          }
        }`,
        { first, skip },
        signal,
      );
      return data.goodStates;
    },
  };
}

export interface OpenpriceToken {
  chainId: number;
  contractAddress: string;
  uid: string;
  tokenName: string;
}

export interface OpenpriceTicker {
  symbol: string;
  priceUsd: number;
  change24hPct: number;
  volume24hBase: number;
  volume24hUsd: number;
  sources: string[];
  updatedAt: string;
}

export function createOpenpriceClient(options: GraphQLClientOptions) {
  return {
    query: <T>(query: string, variables?: Record<string, unknown>, signal?: AbortSignal) =>
      graphqlRequest<T>(options, query, variables, signal),

    async listTokens(chainId?: number, signal?: AbortSignal): Promise<OpenpriceToken[]> {
      const data = await graphqlRequest<{ tokens: OpenpriceToken[] }>(
        options,
        `query OpenpriceTokens($chainId: Int) {
          tokens(chainId: $chainId) { chainId contractAddress uid tokenName }
        }`,
        chainId !== undefined ? { chainId } : undefined,
        signal,
      );
      return data.tokens;
    },

    async getTickers(symbols: string[], signal?: AbortSignal): Promise<OpenpriceTicker[]> {
      if (!symbols.length) return [];
      const data = await graphqlRequest<{ tickers: OpenpriceTicker[] }>(
        options,
        `query OpenpriceTickers($symbols: [String!]!) {
          tickers(symbols: $symbols) {
            symbol priceUsd change24hPct volume24hBase volume24hUsd sources updatedAt
          }
        }`,
        { symbols },
        signal,
      );
      return data.tickers;
    },
  };
}
