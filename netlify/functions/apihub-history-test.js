
export const handler = async () => {
  try {
    const key = process.env.APIHUB_API_KEY;

    if (!key) {
      throw new Error("APIHUB_API_KEY is missing");
    }

    const url = new URL(
      "https://proxy.apihub.io/sportybet/v1/match/upcoming"
    );

    url.searchParams.set("sport_id", "sr:sport:1");
    url.searchParams.set("tournament_ids", "sr:tournament:17");

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${key}`
      }
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        `APIHub HTTP ${response.status}: ${JSON.stringify(data)}`
      );
    }

    const root = data?.data ?? data;
    const tournaments = root?.tournaments ?? [];

    const fixtures = [];

    for (const tournament of tournaments) {
      for (const event of tournament.events ?? []) {
        const timestamp = Number(event.startTimestamp || 0);

        fixtures.push({
          eventId: event.id,
          gameId: event.gameId,
          competition: tournament.name,
          country: tournament.category?.name,
          home: event.homeTeam?.name,
          away: event.awayTeam?.name,
          kickoffUTC: timestamp
            ? new Date(timestamp * 1000).toISOString()
            : null,
          status: event.match_status?.name ?? null,
          markets: event.markets?.length ?? 0
        });
      }
    }

    const targets = [
      ["Coventry City", "Chelsea"],
      ["Manchester United", "Nottingham Forest"],
      ["Crystal Palace", "Arsenal"]
    ];

    const comparisons = targets.map(([home, away]) => ({
      expected: `${home} vs ${away}`,
      found: fixtures.filter(f =>
        f.home?.toLowerCase() === home.toLowerCase() &&
        f.away?.toLowerCase() === away.toLowerCase()
      )
    }));

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "APIHub SportyBet Premier League reference comparison",
        tournamentCount: tournaments.length,
        totalEvents: root.totalEvents ?? fixtures.length,
        fixturesRetrieved: fixtures.length,
        comparisons,
        allFixtures: fixtures
      }, null, 2)
    };

  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: error.message
      })
    };
  }
};
