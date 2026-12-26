
export const handler = async () => {
  const endpoint =
    "https://www.sportybet.com/api/gh/factsCenter/wapConfigurableEventsByOrder";

  const headers = {
    "Accept": "application/json, text/plain, */*",
    "Content-Type": "application/json",
    "Origin": "https://www.sportybet.com",
    "Referer": "https://www.sportybet.com/gh/m/",
    "User-Agent":
      "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36"
  };

  const normalize = value =>
    String(value || "")
      .toLowerCase()
      .replace(/\bmanchester united\b/g, "manutd")
      .replace(/\bman utd\b/g, "manutd")
      .replace(/\bfc\b|\bafc\b|\bsc\b/g, "")
      .replace(/[^a-z0-9]/g, "");

  const targets = [
    ["Coventry City", "Chelsea", "14:00"],
    ["Manchester United", "Nottingham Forest", "16:30"],
    ["Crystal Palace", "Arsenal", "19:00"]
  ];

  const allEvents = [];
  const pageReports = [];
  let moreEvents = true;
  let pageNum = 1;
  const maxPages = 20;

  try {
    while (moreEvents && pageNum <= maxPages) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          productId: 3,
          pageNum,
          pageSize: 200
        })
      });

      const raw = await response.text();

      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new Error(
          `Page ${pageNum}: HTTP ${response.status}; response was not JSON: ${raw.slice(0, 300)}`
        );
      }

      if (!response.ok) {
        throw new Error(
          `SportyBet HTTP ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`
        );
      }

      if (payload.bizCode !== 10000) {
        throw new Error(
          `SportyBet API error ${payload.bizCode}: ${payload.message || payload.innerMsg || "Unknown error"}`
        );
      }

      const data = payload.data || {};

      if (!Array.isArray(data.tournaments)) {
        throw new Error("Unexpected response: tournaments array missing");
      }

      let pageEvents = 0;

      for (const tournament of data.tournaments) {
        for (const event of tournament.events || []) {
          pageEvents++;

          const sport = event.sport || {};
          const category = sport.category || {};
          const competition = category.tournament || {};

          allEvents.push({
            eventId: event.eventId,
            gameId: event.gameId,
            sportId: sport.id,
            sportName: sport.name,
            country: category.name,
            competition: competition.name,
            home: event.homeTeamName,
            away: event.awayTeamName,
            kickoff: event.estimateStartTime,
            matchStatus: event.matchStatus
          });
        }
      }

      pageReports.push({
        page: pageNum,
        tournaments: data.tournaments.length,
        events: pageEvents,
        moreEvents: data.moreEvents === true
      });

      moreEvents = data.moreEvents === true;
      pageNum++;

      if (moreEvents) {
        await new Promise(resolve => setTimeout(resolve, 600));
      }
    }

    const sportCounts = {};
    const competitionCounts = {};

    for (const event of allEvents) {
      const sport = event.sportName || event.sportId || "Unknown";
      sportCounts[sport] = (sportCounts[sport] || 0) + 1;

      const competition =
        `${event.country || "Unknown"} - ${event.competition || "Unknown"}`;

      competitionCounts[competition] =
        (competitionCounts[competition] || 0) + 1;
    }

    const comparisons = targets.map(([home, away, time]) => {
      const found = allEvents.filter(event => {
        const correctTeams =
          normalize(event.home) === normalize(home) &&
          normalize(event.away) === normalize(away);

        if (!correctTeams || !event.kickoff) return false;

        const date = new Date(event.kickoff);

        return (
          date.toISOString().slice(0, 10) === "2026-12-27" &&
          date.toISOString().slice(11, 16) === time
        );
      });

      return {
        expected: `${home} vs ${away}`,
        expectedKickoffUTC: `2026-12-27T${time}:00Z`,
        found
      };
    });

    const sampleBySport = {};

    for (const event of allEvents) {
      const sport = event.sportName || event.sportId || "Unknown";

      if (!sampleBySport[sport]) {
        sampleBySport[sport] = [];
      }

      if (sampleBySport[sport].length < 3) {
        sampleBySport[sport].push({
          home: event.home,
          away: event.away,
          competition: event.competition,
          country: event.country,
          kickoff: event.kickoff
            ? new Date(event.kickoff).toISOString()
            : null
        });
      }
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "Direct SportyBet Ghana mobile catalogue",
        source: endpoint,
        region: "Ghana",
        product: "Pre-match",
        pagesChecked: pageReports,
        paginationComplete: !moreEvents,
        totalEvents: allEvents.length,
        sportsFound: Object.keys(sportCounts).length,
        sportCounts,
        referenceFixtureComparison: comparisons,
        sampleFixturesBySport: sampleBySport,
        competitionCounts
      }, null, 2)
    };

  } catch (error) {
    return {
      statusCode: 502,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "Direct SportyBet Ghana mobile catalogue",
        success: false,
        error: error.message,
        pagesCompleted: pageReports,
        eventsRetrievedBeforeError: allEvents.length
      }, null, 2)
    };
  }
};
