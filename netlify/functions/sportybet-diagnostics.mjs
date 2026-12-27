const ENDPOINT =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

const SPORTS = {
  football: { sportId: "sr:sport:1" },
  basketball: { sportId: "sr:sport:2" },
  american_football: { sportId: "sr:sport:16" },
  baseball: { sportId: "sr:sport:3" },
  cricket: { sportId: "sr:sport:21" },
  ice_hockey: { sportId: "sr:sport:4" },
  rugby_league: {
    sportId: "sr:sport:12",
    categoryId: "sr:category:83"
  },
  rugby_union: {
    sportId: "sr:sport:12",
    categoryId: "sr:category:82"
  },
  tennis: { sportId: "sr:sport:5" }
};

const MAX_BATCHES = 20;
const DELAY_MS = 500;
const COUNT = 20;
const MAX_RAW_SAMPLES = 4;

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export default async (request) => {
  try {
    if (request.method !== "GET") {
      return jsonResponse(405, {
        ok: false,
        error: "GET requests only."
      });
    }

    const url = new URL(request.url);

    const date =
      url.searchParams.get("date") || "2026-12-24";

    const sport =
      url.searchParams.get("sport") || "basketball";

    const referenceGameId =
      url.searchParams.get("gameId") || "16520";

    const referenceEventId =
      url.searchParams.get("eventId") || "";

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))
    ) {
      return jsonResponse(400, {
        ok: false,
        error: "Date must use YYYY-MM-DD format."
      });
    }

    const config = SPORTS[sport];

    if (!config) {
      return jsonResponse(400, {
        ok: false,
        error: "Unsupported sport.",
        supportedSports: Object.keys(SPORTS)
      });
    }

    const startTime = Date.parse(
      `${date}T00:00:00.000Z`
    );

    const endTime =
      startTime + 86400000 - 1;

    let cursor = "";
    let totalEventRows = 0;
    let duplicateEventRows = 0;
    let batchesCompleted = 0;
    let paginationComplete = false;

    let stopReason =
      "Maximum batch limit reached.";

    const seenEventIds = new Set();
    const seenCursors = new Set();

    const batches = [];
    const rawSamples = [];

    let referenceEventFound = false;
    let referenceEvent = null;

    for (
      let batchNumber = 1;
      batchNumber <= MAX_BATCHES;
      batchNumber++
    ) {
      const params = new URLSearchParams({
        count: String(COUNT),
        lastId: cursor,
        sportId: config.sportId,
        startTime: String(startTime),
        endTime: String(endTime),
        OperId: "2",
        _t: String(Date.now())
      });

      if (config.categoryId) {
        params.set("categoryId", config.categoryId);
      }

      // Experimental search parameters.
      // We are testing whether SportyBet recognises these.
      if (referenceGameId) {
        params.set("gameId", referenceGameId);
      }

      if (referenceEventId) {
        params.set("eventId", referenceEventId);
      }

      const response = await fetch(
        `${ENDPOINT}?${params}`,
        {
          method: "GET",
          headers: {
            Accept:
              "application/json, text/plain, */*",
            Origin: "https://www.sportybet.com",
            Referer: "https://www.sportybet.com/gh/"
          },
          signal: AbortSignal.timeout(20000)
        }
      );

      const httpStatus = response.status;
      const responseText = await response.text();

      let body;

      try {
        body = JSON.parse(responseText);
      } catch {
        return jsonResponse(502, {
          ok: false,
          error:
            "SportyBet returned a non-JSON response.",
          httpStatus,
          responsePreview: responseText.slice(0, 1000),
          batchesCompleted,
          batches
        });
      }

      if (!response.ok || body.bizCode !== 10000) {
        return jsonResponse(502, {
          ok: false,
          test:
            "SportyBet historical-results search diagnostic",
          sport,
          date,
          httpStatus,
          response: body,
          batchesCompleted,
          totalEventRows,
          uniqueEventIds: seenEventIds.size,
          duplicateEventRows,
          batches
        });
      }

      const tournaments =
        Array.isArray(body?.data?.tournaments)
          ? body.data.tournaments
          : [];

      let eventCount = 0;
      let newUniqueEvents = 0;
      let duplicateEvents = 0;

      const sampleEvents = [];

      for (const tournament of tournaments) {
        const events =
          Array.isArray(tournament.events)
            ? tournament.events
            : [];

        for (const event of events) {
          if (
            !event ||
            typeof event !== "object"
          ) {
            continue;
          }

          eventCount++;
          totalEventRows++;

          const eventId =
            event.eventId || event.id || null;

          const gameId =
            String(event.gameId || "");

          if (
            eventId &&
            seenEventIds.has(eventId)
          ) {
            duplicateEvents++;
            duplicateEventRows++;
          } else if (eventId) {
            seenEventIds.add(eventId);
            newUniqueEvents++;
          }

          const sample = {
            gameId: gameId || null,
            eventId,
            homeTeam:
              event.homeTeamName || null,
            awayTeam:
              event.awayTeamName || null,
            tournament:
              tournament.name || null,
            tournamentId:
              tournament.id || null,
            kickoff:
              event.estimateStartTime ?? null,
            status:
              event.status ?? null,
            matchStatus:
              event.matchStatus ?? null,
            score:
              event.regularTimeScore ??
              event.setScore ??
              event.gameScore ??
              null
          };

          if (sampleEvents.length < 10) {
            sampleEvents.push(sample);
          }

          const gameIdMatches =
            referenceGameId &&
            gameId === referenceGameId;

          const eventIdMatches =
            referenceEventId &&
            eventId === referenceEventId;

          if (gameIdMatches || eventIdMatches) {
            referenceEventFound = true;

            referenceEvent = {
              matchedBy: {
                gameId: Boolean(gameIdMatches),
                eventId: Boolean(eventIdMatches)
              },
              tournament: {
                id: tournament.id ?? null,
                name: tournament.name ?? null
              },
              raw: event
            };
          }

          if (
            rawSamples.length < MAX_RAW_SAMPLES
          ) {
            rawSamples.push({
              gameId: gameId || null,
              eventId,
              tournament:
                tournament.name || null,
              raw: event
            });
          }
        }
      }

      batchesCompleted++;

      const lastTournament =
        tournaments[tournaments.length - 1];

      const nextCursor =
        lastTournament?.id
          ? String(lastTournament.id)
          : "";

      batches.push({
        batch: batchNumber,
        cursorUsed:
          cursor || "(initial request)",
        httpStatus,
        bizCode: body.bizCode,
        tournamentCount: tournaments.length,
        eventCount,
        newUniqueEvents,
        duplicateEvents,
        lastTournament: lastTournament
          ? {
              id: lastTournament.id,
              name: lastTournament.name
            }
          : null,
        moreEvents: body?.data?.moreEvents,
        sampleEvents
      });

      if (body?.data?.moreEvents === false) {
        paginationComplete = true;
        stopReason =
          "SportyBet says there are no more events.";
        break;
      }

      if (body?.data?.moreEvents !== true) {
        stopReason =
          "Pagination stopped: moreEvents was missing or invalid.";
        break;
      }

      if (
        !nextCursor ||
        seenCursors.has(nextCursor)
      ) {
        stopReason =
          "Pagination stopped because the cursor was missing or repeated.";
        break;
      }

      seenCursors.add(nextCursor);
      cursor = nextCursor;

      if (batchNumber < MAX_BATCHES) {
        await new Promise(resolve =>
          setTimeout(resolve, DELAY_MS)
        );
      }
    }

    return jsonResponse(200, {
      ok: true,
      test:
        "SportyBet historical-results search diagnostic",
      source: "SportyBet Ghana",
      endpoint: ENDPOINT,

      sport,
      sportId: config.sportId,
      categoryId: config.categoryId || null,
      date,
      timezone: "Africa/Accra (UTC+0)",

      searchParametersSent: {
        gameId: referenceGameId || null,
        eventId: referenceEventId || null
      },

      referenceGameId,
      referenceEventId:
        referenceEventId || null,

      referenceEventFound,
      referenceEvent,

      maxBatches: MAX_BATCHES,
      batchesCompleted,
      totalEventRows,
      uniqueEventIds: seenEventIds.size,
      duplicateEventRows,

      paginationComplete,
      paginationStoppedBecause: stopReason,

      rawSampleCount: rawSamples.length,
      rawSamples,
      batches
    });

  } catch (error) {
    return jsonResponse(500, {
      ok: false,
      test:
        "SportyBet historical-results search diagnostic",
      error:
        error.message || "Unknown error"
    });
  }
};
