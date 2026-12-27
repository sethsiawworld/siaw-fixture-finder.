
const BASE =
  "https://www.sportybet.com/api/gh/factsCenter/";

async function fetchCatalogue(endpoint) {
  const response = await fetch(BASE + endpoint, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Origin: "https://www.sportybet.com",
      Referer: "https://www.sportybet.com/gh/"
    }
  });

  const body = await response.json();

  return {
    httpStatus: response.status,
    bizCode: body.bizCode,
    data: body.data
  };
}

function findRugbyMatches(value, path = "data", results = []) {
  if (results.length >= 30 || value == null) return results;

  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      findRugbyMatches(item, `${path}[${index}]`, results);
    });
    return results;
  }

  if (typeof value === "object") {
    const ownText = Object.entries(value)
      .filter(([, item]) =>
        typeof item === "string" || typeof item === "number"
      )
      .map(([key, item]) => `${key}: ${item}`)
      .join(" | ");

    if (/rugby/i.test(ownText)) {
      results.push({
        path,
        fields: value
      });
    }

    for (const [key, item] of Object.entries(value)) {
      findRugbyMatches(item, `${path}.${key}`, results);

      if (results.length >= 30) break;
    }
  }

  return results;
}

export default async () => {
  try {
    const [sportList, orderedSportList] = await Promise.all([
      fetchCatalogue("sportList"),
      fetchCatalogue("orderedSportList")
    ]);

    const rugbyMatches = [
      ...findRugbyMatches(sportList.data, "sportList.data")
    ];

    const orderedMatches = findRugbyMatches(
      orderedSportList.data,
      "orderedSportList.data"
    );

    return Response.json({
      ok:
        sportList.httpStatus === 200 &&
        orderedSportList.httpStatus === 200 &&
        sportList.bizCode === 10000 &&
        orderedSportList.bizCode === 10000,

      test: "SportyBet Ghana Rugby League catalogue investigation",

      sportList: {
        httpStatus: sportList.httpStatus,
        bizCode: sportList.bizCode,
        rugbyMatches
      },

      orderedSportList: {
        httpStatus: orderedSportList.httpStatus,
        bizCode: orderedSportList.bizCode,
        rugbyMatches: orderedMatches
      },

      investigation:
        "Checking whether Rugby League appears separately or inside another SportyBet category."
    });

  } catch (error) {
    return Response.json({
      ok: false,
      test: "SportyBet Ghana Rugby League catalogue investigation",
      error: error.message
    }, { status: 500 });
  }
};
