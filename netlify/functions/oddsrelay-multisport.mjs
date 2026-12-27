
function compareFixtures(fixtures) {
  const verified = [];
  const potential = [];
  const review = [];

  const dateGroups = new Map();

  const MAX_KICKOFF_DIFFERENCE_MS = 15 * 60 * 1000;
  const STRONG_KICKOFF_DIFFERENCE_MS = 5 * 60 * 1000;

  const diagnostics = {
    fixturesCompared: fixtures.length,
    sameSportDateKickoffGroups: 0,
    sameKickoffCandidatePairs: 0,
    rejectedSameEventId: 0,
    rejectedCompetition: 0,
    rejectedTeamSimilarity: 0,
    differentKickoffSimilarTeamPairs: 0,
    rejectedKickoffDifference: 0,
    acceptedVerified: 0,
    acceptedPotential: 0,
    acceptedReview: 0,
    acceptedTimeDriftReview: 0,
    samples: {
      differentCompetition: [],
      insufficientTeamSimilarity: [],
      differentKickoff: []
    }
  };

  const addSample = (list, item) => {
    if (list.length < DIAGNOSTIC_SAMPLE_LIMIT) {
      list.push(item);
    }
  };

  // Group only by sport and calendar date.
  // Kickoff differences are checked separately below.
  for (const fixture of fixtures) {
    const key = [
      fixture.sport,
      fixture.date
    ].join("|");

    if (!dateGroups.has(key)) {
      dateGroups.set(key, []);
    }

    dateGroups.get(key).push(fixture);
  }

  const seen = new Set();

  for (const group of dateGroups.values()) {
    if (group.length < 2) continue;

    diagnostics.sameSportDateKickoffGroups++;

    const sorted = [...group].sort(
      (a, b) =>
        Number(a.kickoff || 0) -
        Number(b.kickoff || 0)
    );

    for (let i = 0; i < sorted.length; i++) {
      const first = sorted[i];
      const firstKickoff = Number(first.kickoff);

      for (let j = i + 1; j < sorted.length; j++) {
        const second = sorted[j];
        const secondKickoff = Number(second.kickoff);

        const kickoffDifferenceMs = Math.abs(
          secondKickoff - firstKickoff
        );

        const kickoffDifferenceMinutes =
          kickoffDifferenceMs / 60000;

        if (
          !Number.isFinite(kickoffDifferenceMs)
        ) {
          continue;
        }

        if (!first.eventId || !second.eventId) {
          continue;
        }

        if (first.eventId === second.eventId) {
          diagnostics.rejectedSameEventId++;
          continue;
        }

        const pairKey = [
          first.eventId,
          second.eventId
        ].sort().join("|");

        if (seen.has(pairKey)) continue;

        // Competition must still match.
        if (!sameCompetition(first, second)) {
          diagnostics.rejectedCompetition++;

          addSample(
            diagnostics.samples.differentCompetition,
            {
              first: diagnosticFixture(first),
              second: diagnosticFixture(second),
              kickoffDifferenceMinutes:
                Number(kickoffDifferenceMinutes.toFixed(2)),
              reason:
                "Competition identifiers and names did not match."
            }
          );

          continue;
        }

        // More than 15 minutes is never eligible.
        if (
          kickoffDifferenceMs >
          MAX_KICKOFF_DIFFERENCE_MS
        ) {
          diagnostics.rejectedKickoffDifference++;

          // Diagnostic only: similar teams with a larger
          // kickoff difference are recorded but never accepted.
          const home = compareTeamNames(
            first.home,
            second.home,
            first.league
          );

          const away = compareTeamNames(
            first.away,
            second.away,
            first.league
          );

          const minimumTeamScore = Math.min(
            home.score,
            away.score
          );

          const averageScore =
            (home.score + away.score) / 2;

          if (
            minimumTeamScore >= 0.78 &&
            averageScore >= 0.84
          ) {
            diagnostics.differentKickoffSimilarTeamPairs++;

            addSample(
              diagnostics.samples.differentKickoff,
              {
                first: diagnosticFixture(first),
                second: diagnosticFixture(second),
                homeSimilarity:
                  `${Math.round(home.score * 100)}%`,
                awaySimilarity:
                  `${Math.round(away.score * 100)}%`,
                kickoffDifferenceMinutes:
                  Number(kickoffDifferenceMinutes.toFixed(2)),
                reason:
                  "Team names and competition were sufficiently similar, but kickoff differed by more than 15 minutes. Rejected."
              }
            );
          }

          continue;
        }

        diagnostics.sameKickoffCandidatePairs++;

        // Home is compared only with home.
        // Away is compared only with away.
        // Reversed home/away order is never accepted.
        const home = compareTeamNames(
          first.home,
          second.home,
          first.league
        );

        const away = compareTeamNames(
          first.away,
          second.away,
          first.league
        );

        const minimumTeamScore = Math.min(
          home.score,
          away.score
        );

        const averageScore =
          (home.score + away.score) / 2;

        const exactNames =
          first.home_normalized === second.home_normalized &&
          first.away_normalized === second.away_normalized;

        const strongKickoffMatch =
          kickoffDifferenceMs <=
          STRONG_KICKOFF_DIFFERENCE_MS;

        const timeMatchStatus =
          kickoffDifferenceMs === 0
            ? "exact_kickoff"
            : strongKickoffMatch
              ? "strong_within_5_minutes"
              : "review_within_15_minutes";

        const timeDifferenceText =
          kickoffDifferenceMinutes === 0
            ? "exactly the same kickoff time"
            : `${kickoffDifferenceMinutes.toFixed(2)} minutes apart`;

        const timeReason =
          strongKickoffMatch
            ? `Kickoff times are ${timeDifferenceText}.`
            : `WARNING: Kickoff times are ${timeDifferenceText}. Manual time confirmation is required.`;

        // Keep the existing minimum similarity requirements.
        if (
          !exactNames &&
          (
            minimumTeamScore < 0.78 ||
            averageScore < 0.84
          )
        ) {
          diagnostics.rejectedTeamSimilarity++;

          addSample(
            diagnostics.samples.insufficientTeamSimilarity,
            {
              first: diagnosticFixture(first),
              second: diagnosticFixture(second),
              homeSimilarity:
                `${Math.round(home.score * 100)}%`,
              awaySimilarity:
                `${Math.round(away.score * 100)}%`,
              averageSimilarity:
                `${Math.round(averageScore * 100)}%`,
              kickoffDifferenceMinutes:
                Number(kickoffDifferenceMinutes.toFixed(2)),
              reason:
                "One or both team names did not meet the existing minimum similarity requirements."
            }
          );

          continue;
        }

        seen.add(pairKey);

        const confidence = Math.round(
          averageScore * 100
        );

        const item = {
          sport: first.sport,
          date: first.date,

          // Preserve the first fixture's kickoff for compatibility.
          kickoff: first.kickoff,

          first: {
            bookmaker: "sportybet_gh",
            home: first.home,
            away: first.away,
            league: first.league,
            eventId: first.eventId,
            gameId: first.gameId,
            kickoff: first.kickoff
          },

          second: {
            bookmaker: "sportybet_gh",
            home: second.home,
            away: second.away,
            league: second.league,
            eventId: second.eventId,
            gameId: second.gameId,
            kickoff: second.kickoff
          },

          kickoffDifferenceMinutes:
            Number(kickoffDifferenceMinutes.toFixed(2)),

          timeMatchStatus,

          homeSimilarity:
            `${Math.round(home.score * 100)}%`,

          awaySimilarity:
            `${Math.round(away.score * 100)}%`,

          confidence: `${confidence}%`,

          homeMatchMethod: home.method,
          awayMatchMethod: away.method,

          reason: exactNames
            ? `Identical team names, same competition and date, but separate event IDs. ${timeReason}`
            : `Both home and away names show meaningful spelling, abbreviation or pronunciation similarity, with matching sport, competition and date. ${timeReason} Manual confirmation is required.`
        };

        // Exact team names are verified only when kickoff
        // is exact or within the strongest 5-minute window.
        if (exactNames && strongKickoffMatch) {
          diagnostics.acceptedVerified++;

          verified.push(item);
          continue;
        }

        // A 5-to-15-minute difference is always review-only,
        // even when the team-name similarity is very high.
        if (!strongKickoffMatch) {
          diagnostics.acceptedReview++;
          diagnostics.acceptedTimeDriftReview++;

          review.push(item);
          continue;
        }

        if (
          minimumTeamScore >= 0.90 &&
          averageScore >= 0.92
        ) {
          diagnostics.acceptedPotential++;

          potential.push(item);
        } else {
          diagnostics.acceptedReview++;

          review.push(item);
        }
      }
    }
  }

  const sortComparisons = items =>
    [...items].sort(
      (a, b) =>
        Number(a.kickoff || 0) -
        Number(b.kickoff || 0)
    );

  return {
    verified: sortComparisons(verified),
    potential: sortComparisons(potential),
    review: sortComparisons(review),
    diagnostics
  };
}
