
const BASE_URL =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(body, null, 2)
  };
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function inspectResults(data) {
  const tournaments = Array.isArray(data?.tournaments)
    ? data.tournaments
    : [];

  const samples = [];
  let eventCount = 0;

  for (const tournament of tournaments) {
    const events = Array.isArray(tournament?.events)
      ? tournament.events
      : [];

    eventCount += events.length;

    for (const event of events) {
      if (samples.length >= 8) break;

      samples.push({
        eventId: event.eventId ?? null,
        gameId: event.gameId ?? null,
        homeTeamName: event.homeTeamName ?? null,
        awayTeamName: event.awayTeamName ?? null,
        estimateStartTime: event.estimateStartTime ?? null,
        status: event.status ?? null,
        matchStatus: event.matchStatus ?? null,
        homeScore: event.homeScore ?? null,
        awayScore: event.awayScore ?? null,
        setScore: event.setScore ?? null,
        tournamentId:
          event?.sport?.category?.tournament?.id ??
          tournament?.id ??
          null,
        tournamentName:
          event?.sport?.category?.tournament?.name ??
          tournament?.name ??
          null,
        eventFields: Object.keys(event)
      });
    }
  }

  return {
    tournamentCount: tournaments.length,
    eventCount,
    tournamentSamples: tournaments.slice(0, 8).map(t => ({
      id: t.id ?? null,
      name: t.name ?? null,
      eventCount: Array.isArray(t.events)
        ? t.events.length
        : 0,
      fields: Object.keys(t)
    })),
    eventSamples: samples
  };
}

export const handler = async event => {
  if (event.httpMethod !== "GET") {
    return jsonResponse(405, {
      ok: false,
      error: "Use GET."
    });
  }

  const params = event.queryStringParameters || {};

  const date = String(params.date || "");
  const sportId = String(
    params.sportId || "sr:sport:1"
  );

  if (!validDate(date)) {
    return jsonResponse(400, {
      ok: false,
      error: "Supply a valid date, for example ?date=2026-12-26"
    });
  }

  const startTime = Date.parse(
    `${date}T00:00:00.000Z`
  );

  const endTime = Date.parse(
    `${date}T23:59:59.999Z`
  );

  const query = new URLSearchParams({
    count: "20",
    lastId: "",
    sportId,
    startTime: String(startTime),
    endTime: String(endTime),
    _t: String(Date.now())
  });

  const requestUrl = `${BASE_URL}?${query.toString()}`;

  try {
    const response = await fetch(requestUrl, {
      method: "GET",
      headers: {
        "Accept": "application/json, text/plain, */*",
        "Origin": "https://www.sportybet.com",
        "Referer": "https://www.sportybet.com/gh/"
      },
      signal: AbortSignal.timeout(20000)
    });

    const responseText = await response.text();

    let payload;

    try {
      payload = JSON.parse(responseText);
    } catch {
      return jsonResponse(200, {
        ok: false,
        test: "SportyBet eventResultList",
        date,
        sportId,
        httpStatus: response.status,
        contentType: response.headers.get("content-type"),
        responsePreview: responseText.slice(0, 1500),
        error: "Response was not valid JSON."
      });
    }

    const data = payload?.data || {};

    return jsonResponse(200, {
      ok: response.ok,
      test: "SportyBet Ghana eventResultList",
      date,
      timezone: "Africa/Accra (UTC+0)",
      sportId,
      httpStatus: response.status,
      bizCode: payload?.bizCode ?? null,
      message: payload?.message ?? null,

      responseKeys: Object.keys(payload || {}),
      dataKeys: Object.keys(data || {}),

      moreEvents: data.moreEvents ?? null,

      paginationFields: Object.fromEntries(
        Object.entries(data).filter(([key]) =>
          /cursor|last|next|page|more|count|total/i.test(key)
        )
      ),

      ...inspectResults(data),

      request: {
        method: "GET",
        endpoint: BASE_URL,
        count: 20,
        lastId: "",
        startTime,
        endTime
      }
    });

  } catch (error) {
    return jsonResponse(502, {
      ok: false,
      test: "SportyBet Ghana eventResultList",
      date,
      sportId,
      error: error?.message || String(error)
    });
  }
};
