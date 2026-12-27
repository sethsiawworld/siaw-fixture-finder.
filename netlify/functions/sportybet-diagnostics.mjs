
const ENDPOINT =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

const SPORT_ID = "sr:sport:12";
const CATEGORY_ID = "sr:category:83";
const SPORT_NAME = "Rugby League";
const MAX_BATCHES = 20;
const DELAY_MS = 500;

export default async (request) => {
  try {
    const url = new URL(request.url);
    const date = url.searchParams.get("date") || "2026-12-26";

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json(
        { ok: false, error: "Date must use YYYY-MM-DD format." },
        { status: 400 }
      );
    }

    const startTime = Date.parse(`${date}T00:00:00.000Z`);
    const endTime = startTime + 86400000 - 1;

    let cursor = "";
    let totalEventRows = 0;
    let duplicateEventRows = 0;
    let batchesCompleted = 0;
    let stopReason = "Maximum batch limit reached.";

    const seenEventIds = new Set();
    const seenCursors = new Set();
    const batches = [];

    for (
      let batchNumber = 1;
      batchNumber <= MAX_BATCHES;
      batchNumber++
    ) {
      const params = new URLSearchParams({
        count: "20",
        lastId: cursor,
        sportId: SPORT_ID,
        categoryId: CATEGORY_ID,
        startTime: String(startTime),
        endTime: String(endTime),
        OperId: "2",
        _t: String(Date.now())
      });

      const response = await fetch(
        `${ENDPOINT}?${params}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json, text/plain, */*",
            Origin: "https://www.sportybet.com",
            Referer: "https://www.sportybet.com/gh/"
          }
        }
      );

      const httpStatus = response.status;
      const body = await response.json();

      if (!response.ok || body.bizCode !== 10000) {
        return Response.json({
          ok: false,
          test: "SportyBet Ghana historical Rugby League results",
          sport: SPORT_NAME,
          sportId: SPORT_ID,
          categoryId: CATEGORY_ID,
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

      const tournaments = body?.data?.tournaments || [];

      let eventCount = 0;
      let newUniqueEvents = 0;
      let duplicateEvents = 0;

      const sampleEvents = [];

      for (const tournament of tournaments) {
        for (const event of tournament.events || []) {
          eventCount++;
          totalEventRows++;

          const eventId = event.eventId || event.id || null;

          if (eventId && seenEventIds.has(eventId)) {
            duplicateEvents++;
            duplicateEventRows++;
          } else if (eventId) {
            seenEventIds.add(eventId);
            newUniqueEvents++;
          }

          if (sampleEvents.length < 10) {
            sampleEvents.push({
              eventId,
              gameId: event.gameId,
              homeTeam: event.homeTeamName,
              awayTeam: event.awayTeamName,
              tournament: tournament.name,
              kickoff: event.estimateStartTime,
              status: event.status,
              matchStatus: event.matchStatus,
              score:
                event.regularTimeScore ??
                event.setScore ??
                event.gameScore ??
                null
            });
          }
        }
      }

      batchesCompleted++;

      const lastTournament =
        tournaments[tournaments.length - 1];

      const nextCursor = lastTournament?.id || "";

      batches.push({
        batch: batchNumber,
        cursorUsed: cursor || "(initial request)",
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

      if (body?.data?.moreEvents !== true) {
        stopReason = "SportyBet says there are no more events.";
        break;
      }

      if (!nextCursor || seenCursors.has(nextCursor)) {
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

    return Response.json({
      ok: true,
      test: "SportyBet Ghana historical Rugby League results",
      sport: SPORT_NAME,
      sportId: SPORT_ID,
      categoryId: CATEGORY_ID,
      date,
      timezone: "Africa/Accra (UTC+0)",
      maxBatches: MAX_BATCHES,
      batchesCompleted,
      totalEventRows,
      uniqueEventIds: seenEventIds.size,
      duplicateEventRows,
      paginationStoppedBecause: stopReason,
      batches
    });

  } catch (error) {
    return Response.json(
      {
        ok: false,
        test: "SportyBet Ghana historical Rugby League results",
        error: error.message
      },
      { status: 500 }
    );
  }
};
