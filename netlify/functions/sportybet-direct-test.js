
exports.handler = async function () {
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

  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Current-Country": "GH"
      }
    });

    const raw = await response.text();

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }

    const data = body?.data || {};
    const tournaments = Array.isArray(data.tournaments)
      ? data.tournaments
      : [];

    const fixtures = tournaments.flatMap(tournament =>
      (tournament.events || []).map(event => ({
        eventId: event.eventId,
        home: event.homeTeamName,
        away: event.awayTeamName,
        kickoff: event.estimateStartTime,
        competition: tournament.name,
        country: tournament.categoryName
      }))
    );

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "SportyBet Ghana direct feed",
        httpStatus: response.status,
        bizCode: body?.bizCode ?? null,
        providerMessage: body?.message ?? null,
        totalFixtures: data.totalNum ?? fixtures.length,
        tournamentsFound: tournaments.length,
        fixturesFound: fixtures.length,
        fixtures: fixtures.slice(0, 5),
        responseKeys: body ? Object.keys(body) : [],
        rawPreview: body ? undefined : raw.slice(0, 500)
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
