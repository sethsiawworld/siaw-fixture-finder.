
export const handler = async () => {
  const base =
    "https://www.sportybet.com/api/gh/factsCenter";

  const headers = {
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Origin: "https://www.sportybet.com",
    Referer: "https://www.sportybet.com/gh/m/",
    "User-Agent":
      "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36"
  };

  const getJson = async (url, options = {}) => {
    const response = await fetch(url, {
      ...options,
      headers
    });

    const raw = await response.text();

    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error(
        `HTTP ${response.status}: response was not JSON: ${raw.slice(0, 300)}`
      );
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`);
    }

    if (payload.bizCode !== 10000) {
      throw new Error(
        `SportyBet error ${payload.bizCode}: ${payload.message || payload.innerMsg || "Unknown error"}`
      );
    }

    return payload;
  };

  try {
    let pageNum = 1;
    let moreEvents = true;
    let selected = null;
    let pagesChecked = 0;

    while (moreEvents && pageNum <= 20 && !selected) {
      const payload = await getJson(
        `${base}/wapConfigurableEventsByOrder`,
        {
          method: "POST",
          body: JSON.stringify({
            productId: 3,
            pageNum,
            pageSize: 200
          })
        }
      );

      pagesChecked++;

      for (const tournament of payload.data.tournaments || []) {
        for (const event of tournament.events || []) {
          const sport = event.sport || {};
          const category = sport.category || {};
          const competition = category.tournament || {};

          const sportName = String(sport.name || "").toLowerCase();
          const competitionName = String(competition.name || "");

          const isRealBasketball =
            sportName === "basketball" &&
            !/virtual|esport|e-?basket/i.test(
              `${competitionName} ${category.name || ""} ${event.homeTeamName || ""} ${event.awayTeamName || ""}`
            );

          if (
            isRealBasketball &&
            event.eventId &&
            event.estimateStartTime > Date.now()
          ) {
            selected = {
              eventId: event.eventId,
              gameId: event.gameId,
              sport: sport.name,
              country: category.name,
              competition: competitionName,
              home: event.homeTeamName,
              away: event.awayTeamName,
              kickoff: new Date(event.estimateStartTime).toISOString(),
              matchStatus: event.matchStatus
            };
            break;
          }
        }

        if (selected) break;
      }

      moreEvents = payload.data.moreEvents === true;
      pageNum++;
    }

    if (!selected) {
      throw new Error(
        "No upcoming real basketball fixture was found in the catalogue."
      );
    }

    const detailsUrl =
      `${base}/event?productId=3&eventId=${encodeURIComponent(selected.eventId)}`;

    const detailsPayload = await getJson(detailsUrl);

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "SportyBet Ghana real basketball event markets",
        source: detailsUrl,
        cataloguePagesChecked: pagesChecked,
        selectedFixture: selected,
        detailsSuccess: true,
        detailsData: detailsPayload.data
      }, null, 2)
    };

  } catch (error) {
    return {
      statusCode: 502,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "SportyBet Ghana real basketball event markets",
        success: false,
        error: error.message
      }, null, 2)
    };
  }
};
