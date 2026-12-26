
export const handler = async () => {
  const API_KEY = process.env.APIHUB_API_KEY;

  if (!API_KEY) {
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: "APIHUB_API_KEY is missing from Netlify environment variables."
      })
    };
  }

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${API_KEY}`
  };

  async function request(path) {
    const response = await fetch(
      `https://proxy.apihub.io/sportybet${path}`,
      { method: "GET", headers }
    );

    const raw = await response.text();

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw.slice(0, 5000);
    }

    return {
      httpStatus: response.status,
      data
    };
  }

  try {
    const sports = await request("/v1/general/sports");

    if (sports.httpStatus !== 200) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          test: "APIHub SportyBet historical test",
          step: "Retrieve available sports",
          result: sports
        }, null, 2)
      };
    }

    const results = await request(
      "/v1/match/results?sport_id=sr%3Asport%3A1&date=2026-12-24&page=1&page_size=100"
    );

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        test: "APIHub SportyBet historical test",
        requestedDate: "2026-12-24",
        sport: "Football",
        sportsRequest: sports,
        historicalResults: results
      }, null, 2)
    };
  } catch (error) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        error: "APIHub request failed",
        message: error.message
      })
    };
  }
};
