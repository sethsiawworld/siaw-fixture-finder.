
const ENDPOINT =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

function response(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(body, null, 2)
  };
}

function getEvents(data) {
  const tournaments = Array.isArray(data?.tournaments)
    ? data.tournaments
    : [];

  return tournaments.flatMap(t =>
    (Array.isArray(t.events) ? t.events : []).map(e => ({
      eventId: e.eventId ?? null,
      gameId: e.gameId ?? null,
      home: e.homeTeamName ?? null,
      away: e.awayTeamName ?? null,
      status: e.status ?? null,
      matchStatus: e.matchStatus ?? null,
      setScore: e.setScore ?? null,
      gameScore: e.gameScore ?? null,
      regularTimeScore: e.regularTimeScore ?? null,
      tournamentId: t.id ?? null,
      tournamentName: t.name ?? null
    }))
  );
}

async function requestResults(date, lastId) {
  const startTime = Date.parse(`${date}T00:00:00.000Z`);
  const endTime = Date.parse(`${date}T23:59:59.999Z`);

  const params = new URLSearchParams({
    count: "20",
    lastId,
    sportId: "sr:sport:1",
    startTime: String(startTime),
    endTime: String(endTime),
    OperId: "2",
    _t: String(Date.now())
  });

  const url = `${ENDPOINT}?${params}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Origin: "https://www.sportybet.com",
      Referer: "https://www.sportybet.com/gh/"
    },
    signal: AbortSignal.timeout(20000)
  });

  const text = await res.text();

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(
      `HTTP ${res.status}: response was not JSON: ${text.slice(0, 500)}`
    );
  }

  return {
    httpStatus: res.status,
    bizCode: payload?.bizCode ?? null,
    message: payload?.message ?? null,
    data: payload?.data ?? {},
    url
  };
}

export const handler = async event => {
  if (event.httpMethod !== "GET") {
    return response(405, { ok: false, error: "Use GET." });
  }

  const date = String(
    event.queryStringParameters?.date || ""
  );

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return response(400, {
      ok: false,
      error: "Supply date=YYYY-MM-DD."
    });
  }

  try {
    // Request the first batch using the documented Results-page
    // operation identifier.
    const first = await requestResults(date, "");

    if (
      first.httpStatus !== 200 ||
      first.bizCode !== 10000
    ) {
      return response(200, {
        ok: false,
        stage: "first batch",
        httpStatus: first.httpStatus,
        bizCode: first.bizCode,
        message: first.message
      });
    }

    const firstTournaments = Array.isArray(
      first.data.tournaments
    ) ? first.data.tournaments : [];

    const firstEvents = getEvents(first.data);

    if (firstTournaments.length === 0) {
      return response(200, {
        ok: true,
        date,
        message: "First request returned no tournament groups.",
        moreEvents: first.data.moreEvents ?? null
      });
    }

    // Test the last tournament ID as the continuation cursor.
    const cursorTournament =
      firstTournaments[firstTournaments.length - 1];

    const cursor = String(cursorTournament.id || "");

    if (!cursor) {
      return response(200, {
        ok: false,
        error: "Last tournament did not contain an ID.",
        firstTournamentCount: firstTournaments.length
      });
    }

    const second = await requestResults(date, cursor);

    const secondEvents = getEvents(second.data);

    const firstIds = new Set(
      firstEvents.map(e => e.eventId).filter(Boolean)
    );

    const secondIds = secondEvents
      .map(e => e.eventId)
      .filter(Boolean);

    const overlap = secondIds.filter(id =>
      firstIds.has(id)
    );

    return response(200, {
      ok: true,
      test: "SportyBet results tournament cursor",
      date,
      operationIdentifier: 2,

      firstBatch: {
        httpStatus: first.httpStatus,
        bizCode: first.bizCode,
        tournamentCount: firstTournaments.length,
        eventCount: firstEvents.length,
        moreEvents: first.data.moreEvents ?? null,
        firstEventIds: firstEvents.slice(0, 5).map(e => e.eventId),
        lastEventIds: firstEvents.slice(-5).map(e => e.eventId),
        lastTournament: {
          id: cursorTournament.id ?? null,
          name: cursorTournament.name ?? null,
          categoryId: cursorTournament.categoryId ?? null,
          categoryName: cursorTournament.categoryName ?? null
        },
        scoreSamples: firstEvents.slice(0, 5)
      },

      secondBatch: {
        cursorUsed: cursor,
        httpStatus: second.httpStatus,
        bizCode: second.bizCode,
        message: second.message,
        tournamentCount: Array.isArray(second.data.tournaments)
          ? second.data.tournaments.length
          : 0,
        eventCount: secondEvents.length,
        moreEvents: second.data.moreEvents ?? null,
        eventIds: secondIds.slice(0, 15)
      },

      comparison: {
        firstBatchUniqueEventIds: firstIds.size,
        secondBatchUniqueEventIds: new Set(secondIds).size,
        overlappingEventIds: overlap.length,
        appearsToAdvance:
          secondEvents.length > 0 &&
          overlap.length < secondIds.length
      },

      nextTournamentSamples: (
        Array.isArray(second.data.tournaments)
          ? second.data.tournaments
          : []
      ).slice(0, 5).map(t => ({
        id: t.id ?? null,
        name: t.name ?? null,
        eventCount: Array.isArray(t.events)
          ? t.events.length
          : 0
      }))
    });

  } catch (error) {
    return response(502, {
      ok: false,
      error: error?.message || String(error)
    });
  }
};
