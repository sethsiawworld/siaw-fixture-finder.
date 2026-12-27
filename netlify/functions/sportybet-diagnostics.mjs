
const BASE =
  "https://www.sportybet.com/api/gh/factsCenter/";

const ENDPOINTS = [
  "orderedSportList",
  "sportList"
];

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(body, null, 2)
  };
}

async function testEndpoint(name) {
  const url = `${BASE}${name}?_t=${Date.now()}`;

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json, text/plain, */*",
        Origin: "https://www.sportybet.com",
        Referer: "https://www.sportybet.com/gh/"
      },
      signal: AbortSignal.timeout(20000)
    });

    const text = await response.text();

    let payload;

    try {
      payload = JSON.parse(text);
    } catch {
      payload = { rawResponse: text.slice(0, 5000) };
    }

    return {
      endpoint: name,
      httpStatus: response.status,
      bizCode: payload?.bizCode ?? null,
      message: payload?.message ?? null,
      payload
    };

  } catch (error) {
    return {
      endpoint: name,
      error: error?.message || String(error)
    };
  }
}

export const handler = async event => {
  if (event.httpMethod !== "GET") {
    return jsonResponse(405, {
      ok: false,
      error: "Use GET."
    });
  }

  const results = [];

  for (const endpoint of ENDPOINTS) {
    results.push(await testEndpoint(endpoint));
  }

  return jsonResponse(200, {
    ok: true,
    test: "SportyBet Ghana sport ID discovery",
    region: "Ghana",
    endpointsTested: ENDPOINTS,
    results
  });
};
