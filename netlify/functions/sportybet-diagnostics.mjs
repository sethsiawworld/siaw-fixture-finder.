
const ENDPOINT =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

const SPORT_ID = "sr:sport:2";
const SPORT_NAME = "Basketball";

const MAX_BATCHES = 20;
const DELAY_MS = 500;

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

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

async function fetchBatch(date, cursor) {
  const startTime = Date.parse(`${date}T00:00:00.000Z`);
  const endTime = Date.parse(`${date}T23:59:59.999Z`);

  const params = new URLSearchParams({
    count: "20",
    lastId: cursor,
    sportId: SPORT_ID,
    startTime: String(startTime),
    endTime: String(endTime),
    OperId: "2",
    _t: String(Date.now())
  });

  const res = await fetch(`${ENDPOINT}?${params}`, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Origin: "https://www.sportybet.com",
      Referer: "https://www.sportybet.com/gh/"
    },
    signal: AbortSignal.timeout(20000)
  });

  const text = await res.text();
  const payload = JSON.parse(text);

  return {
    httpStatus: res.status,
    bizCode: payload?.bizCode ?? null,
    message: payload?.message ?? null,
    data: payload?.data ?? {}
  };
}

export const handler = async event => {
  if (event.httpMethod !== "GET") {
    return jsonResponse(405, {
      ok: false,
      error: "Use GET."
    });
  }

  const date = String(
    event.queryStringParameters?.date || "2026-12-26"
  );

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return jsonResponse(400, {
      ok: false,
      error: "Supply date=YYYY-MM-DD."
    });
  }

  try {
    let cursor = "";
    const seenEventIds = new Set();
    const seenCursors = new Set();
    const batches = [];

    let totalRecords = 0;
    let duplicateRecords = 0;

    let stoppedReason =
      "Maximum test batches reached.";

    for (
      let number = 1;
      number <= MAX_BATCHES;
      number++
    ) {
      if (number > 1) {
        await sleep(DELAY_MS);
      }

      const result = await fetchBatch(date, cursor);

      if (
        result.httpStatus !== 200 ||
        result.bizCode !== 10000
      ) {
        stoppedReason = "Request failed.";

        batches.push({
          batch: number,
          cursorUsed: cursor || "(initial request)",
          httpStatus: result.httpStatus,
          bizCode: result.bizCode,
          message: result.message
        });

        break;
      }

      const tournaments =
        Array.isArray(result.data.tournaments)
          ? result.data.tournaments
          : [];

      let batchEvents = 0;
      let batchDuplicates = 0;

      const sampleEvents = [];

      for (const tournament of tournaments) {
        const events = Array.isArray(tournament.events)
          ? tournament.events
          : [];

        for (const match of events) {
          if (!match.eventId) continue;

          const eventId = String(match.eventId);

          batchEvents++;

          if (seenEventIds.has(eventId)) {
            batchDuplicates++;
            duplicateRecords++;
          } else {
            seenEventIds.add(eventId);
          }

          if (sampleEvents.length < 5) {
            sampleEvents.push({
              eventId: match.eventId,
              gameId: match.gameId ?? null,
              homeTeam: match.homeTeamName ?? null,
              awayTeam: match.awayTeamName ?? null,
              tournament: tournament.name ?? null,
              kickoff: match.estimateStartTime ?? null,
              status: match.status ?? null,
              matchStatus: match.matchStatus ?? null,
              score:
                match.regularTimeScore ??
                match.setScore ??
                match.gameScore ??
                null
            });
          }
        }
      }

      totalRecords += batchEvents;

      const lastTournament =
        tournaments[tournaments.length - 1];

      const nextCursor =
        String(lastTournament?.id || "");

      batches.push({
        batch: number,
        cursorUsed: cursor || "(initial request)",
        httpStatus: result.httpStatus,
        bizCode: result.bizCode,
        tournamentCount: tournaments.length,
        eventCount: batchEvents,
        newUniqueEvents:
          batchEvents - batchDuplicates,
        duplicateEvents: batchDuplicates,
        lastTournament: lastTournament
          ? {
              id: lastTournament.id,
              name: lastTournament.name
            }
          : null,
        moreEvents:
          result.data.moreEvents ?? null,
        sampleEvents
      });

      if (result.data.moreEvents !== true) {
        stoppedReason =
          "SportyBet says there are no more events.";
        break;
      }

      if (!nextCursor) {
        stoppedReason =
          "No next tournament cursor was returned.";
        break;
      }

      if (
        seenCursors.has(nextCursor) ||
        nextCursor === cursor
      ) {
        stoppedReason =
          "Cursor repeated; pagination stopped safely.";
        break;
      }

      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    return jsonResponse(200, {
      ok: true,
      test: "SportyBet Ghana historical basketball results",
      sport: SPORT_NAME,
      sportId: SPORT_ID,
      date,
      timezone: "Africa/Accra (UTC+0)",
      maxBatches: MAX_BATCHES,
      batchesCompleted: batches.length,
      totalEventRows: totalRecords,
      uniqueEventIds: seenEventIds.size,
      duplicateEventRows: duplicateRecords,
      paginationStoppedBecause: stoppedReason,
      batches
    });

  } catch (error) {
    return jsonResponse(502, {
      ok: false,
      sport: SPORT_NAME,
      sportId: SPORT_ID,
      error: error?.message || String(error)
    });
  }
};
