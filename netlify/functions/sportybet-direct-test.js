
export const handler = async () => {
  const url = new URL(
    "https://www.sportybet.com/api/gh/factsCenter/pcUpcomingEvents"
  );

  const params = {
    sportId: "sr:sport:1",
    marketId: "1,18,10,29,11,26,36,14,60100",
    pageSize: "5",
    pageNum: "1",
    todayGames: "false",
    timeline: "720",
    option: "1",
    _t: String(Date.now())
  };

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Current-Country": "GH",
        "User-Agent": "Mozilla/5.0"
      }
    });

    const raw = await response.text();

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "SportyBet Ghana direct feed",
        httpStatus: response.status,
        providerCode: parsed?.bizCode ?? null,
        providerMessage: parsed?.message ?? null,
        response: parsed ?? raw.slice(0, 10000)
      }, null, 2)
    };
  } catch (error) {
    return {
      statusCode: 502,
      body: JSON.stringify({
        test: "SportyBet Ghana direct feed",
        error: error.message
      })
    };
  }
};
