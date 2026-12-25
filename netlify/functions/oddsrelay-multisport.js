
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Siaw Fixture Finder</title>

<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#080d18;color:#edf2ff;font-family:Arial,sans-serif;padding:18px}
main{max-width:850px;margin:auto}
h1{font-size:25px;letter-spacing:1px;margin-bottom:5px}
h3{margin-top:0}
.sub{color:#9eacc5;font-size:13px;margin-bottom:22px}
.panel{background:#111a2b;border:1px solid #263550;border-radius:13px;padding:16px;margin:14px 0}
label{display:block;color:#aebbd1;font-size:13px;margin-bottom:7px}
input,button,select{font:inherit;border-radius:9px;padding:12px;border:1px solid #344563}
input,select{background:#080f1d;color:white;width:100%;margin-bottom:12px}
button{background:#e4b84f;color:#111827;font-weight:bold;border:0;cursor:pointer}
button:disabled{opacity:.5}
.secondary{background:#263550;color:#edf2ff}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}
.stat{background:#0b1424;border-radius:9px;padding:12px;text-align:center}
.stat strong{display:block;font-size:23px;color:#e4b84f}
.stat span{font-size:11px;color:#aebbd1}
.small{font-size:12px;color:#9eacc5}
.status{font-size:13px;color:#e4b84f;margin-top:10px;line-height:1.6;overflow-wrap:anywhere}
.result{border:1px solid #30415e;border-radius:11px;padding:13px;margin:12px 0;background:#0c1525}
.teams{font-size:15px;font-weight:bold;line-height:1.5}
.meta{font-size:12px;color:#9eacc5;margin:6px 0}
.pill{display:inline-block;background:#24344e;border-radius:20px;padding:5px 9px;font-size:11px;margin:4px 3px 4px 0}
.bars{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:10px 0}
.bar{background:#17243a;border-radius:7px;padding:8px;font-size:11px;color:#aebbd1;overflow-wrap:anywhere}
.bar b{display:block;color:#edf2ff;font-size:13px;margin-top:4px}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.actions button{padding:8px 11px;font-size:12px}
hr{border:0;border-top:1px solid #263550;margin:15px 0}
.hidden{display:none}
.empty{color:#aebbd1;font-size:13px;text-align:center;padding:20px}
.sport-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:12px 0}
.sport-option{display:flex;align-items:center;gap:8px;background:#0b1424;padding:10px;border-radius:8px;color:#dce5f7;font-size:13px}
.sport-option input{width:auto;margin:0;accent-color:#e4b84f}
.rule{padding:10px;background:#0b1424;border-radius:8px;margin-top:8px;font-size:12px;color:#aebbd1;line-height:1.6}
.section-title{margin:22px 0 8px}
.diagnostic{background:#0b1424;border:1px solid #263550;border-radius:9px;padding:12px;margin-top:12px}
.diagnostic div{font-size:12px;color:#aebbd1;line-height:1.7}
.diagnostic b{color:#edf2ff}
@media(max-width:420px){
 body{padding:12px}
 .stats{gap:6px}
 .stat{padding:9px 4px}
 .stat strong{font-size:20px}
 .sport-grid{grid-template-columns:1fr 1fr}
 .bars{grid-template-columns:1fr 1fr}
}
</style>
</head>

<body>
<main>

<h1>SIAW FIXTURE FINDER</h1>
<div class="sub" id="pageSubtitle">SportyBet Ghana vs Football.com Ghana · Multi-sport fixture scanner</div>

<section class="panel">

<label for="scanDate">Choose fixture date</label>
<input id="scanDate" type="date">

<label for="bookmakerSelect">Select bookmaker to search</label>
<select id="bookmakerSelect">
<option value="both">Both bookmakers — Compare fixtures</option>
<option value="sportybet_gh">SportyBet Ghana only</option>
<option value="footballcom_gh">Football.com Ghana only</option>
</select>

<div class="small" id="bookmakerNote">Both bookmakers will be searched and compared.</div>

<h3>Select sports</h3>

<div class="sport-grid" id="sportOptions">
<label class="sport-option"><input type="checkbox" value="all" checked> All Sports</label>
<label class="sport-option"><input type="checkbox" value="soccer"> Football</label>
<label class="sport-option"><input type="checkbox" value="basketball"> Basketball</label>
<label class="sport-option"><input type="checkbox" value="american_football"> American Football</label>
<label class="sport-option"><input type="checkbox" value="baseball"> Baseball</label>
<label class="sport-option"><input type="checkbox" value="cricket"> Cricket</label>
<label class="sport-option"><input type="checkbox" value="ice_hockey"> Ice Hockey</label>
<label class="sport-option"><input type="checkbox" value="rugby_league"> Rugby League</label>
<label class="sport-option"><input type="checkbox" value="rugby_union"> Rugby Union</label>
<label class="sport-option"><input type="checkbox" value="tennis"> Tennis</label>
</div>

<button id="scanBtn" style="width:100%">SCAN FIXTURES</button>
<div id="status" class="status">Ready to scan.</div>

<div class="rule">
<b>Mandatory matching rules</b><br>
Same sport · Same actual league · Same date · Exact kickoff timestamp · Separate event IDs · Independent home-team check · Independent away-team check · Correct home-and-away order · Different name representations.
</div>

<div class="rule">
Team spelling, abbreviations, pronunciation and transliteration are checked independently. Identical names cannot qualify as name-variation matches. Similarity alone is never enough.
</div>

<div id="diagnosticPanel" class="diagnostic hidden">
<b>Scan diagnostics</b>
<div id="diagnosticResults"></div>
</div>

</section>

<section class="panel">
<div class="stats">
<div class="stat"><strong id="fixtureCount">0</strong><span>Bookmaker fixtures</span></div>
<div class="stat"><strong id="pairCount">0</strong><span>Matched pairs</span></div>
<div class="stat"><strong id="savedCount">0</strong><span>Saved pairs</span></div>
</div>
</section>

<section id="verifiedSection">
<h3 class="section-title">Verified shared fixtures</h3>
<div class="small">The same OddsRelay event ID is listed by both bookmakers. These are not name-variation matches.</div>
<div id="verifiedResults"><div class="empty">No scan completed yet.</div></div>
</section>

<section id="potentialSection">
<h3 class="section-title">Potential name matches</h3>
<div class="small">Different event records with independently supported home-team and away-team name variations.</div>
<div id="results"><div class="empty">Choose a date and tap Scan Fixtures.</div></div>
</section>

<section id="reviewSection">
<h3 class="section-title">Needs review</h3>
<div class="small">Different event records meeting the fixture conditions, but without enough evidence for automatic matching.</div>
<div id="reviewResults"><div class="empty">No uncertain matches found.</div></div>
</section>

<section class="panel">
<div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
<h3 style="margin:0">Saved pairs</h3>
<button class="secondary" id="showSaved">View saved</button>
</div>
<div id="savedResults" class="hidden"></div>
</section>

<section class="panel">
<h3>All loaded fixtures</h3>
<div id="fixtureList" class="small">No fixtures loaded yet.</div>
</section>

</main>

<script>
const ENDPOINT="/.netlify/functions/oddsrelay-multisport";

const SOURCES={
 sportybet_gh:"SportyBet Ghana",
 footballcom_gh:"Football.com Ghana"
};

const SPORTS=[
 "american_football","baseball","basketball","cricket",
 "ice_hockey","rugby_league","rugby_union","soccer","tennis"
];

const $=id=>document.getElementById(id);

const today=new Date();

$("scanDate").value=[
 today.getUTCFullYear(),
 String(today.getUTCMonth()+1).padStart(2,"0"),
 String(today.getUTCDate()).padStart(2,"0")
].join("-");

let currentPairs=[];
let currentVerified=[];
let currentReview=[];
let currentFixtures=[];

function savedPairs(){
 try{
  return JSON.parse(localStorage.getItem("siawSavedPairs")||"[]");
 }catch(e){
  return [];
 }
}

function updateSavedCount(){
 $("savedCount").textContent=savedPairs().length;
}

updateSavedCount();

function updateBookmakerNote(){
 const choice=$("bookmakerSelect").value;

 if(choice==="sportybet_gh"){
  $("bookmakerNote").textContent="Only SportyBet Ghana fixtures will be requested. Cross-bookmaker comparison is disabled.";
  $("pageSubtitle").textContent="SportyBet Ghana · Multi-sport fixture scanner";
 }else if(choice==="footballcom_gh"){
  $("bookmakerNote").textContent="Only Football.com Ghana fixtures will be requested. Cross-bookmaker comparison is disabled.";
  $("pageSubtitle").textContent="Football.com Ghana · Multi-sport fixture scanner";
 }else{
  $("bookmakerNote").textContent="Both bookmakers will be searched and compared.";
  $("pageSubtitle").textContent="SportyBet Ghana vs Football.com Ghana · Multi-sport fixture scanner";
 }
}

$("bookmakerSelect").addEventListener("change",updateBookmakerNote);
updateBookmakerNote();

function clean(s){
 return String(s||"").normalize("NFD")
 .replace(/[\u0300-\u036f]/g,"")
 .toLowerCase()
 .replace(/&/g," and ")
 .replace(/[^a-z0-9\s]/g," ")
 .replace(/\s+/g," ").trim();
}

const generic=new Set([
 "fc","cf","sc","ac","club","football","soccer","team",
 "the","afc","fk","sv","if","bk","bc",
 "w","women","woman","female","ladies",
 "m","men","man","male"
]);

const abbreviations={
 "utd":"united",
 "united":"united",
 "st":"saint",
 "saint":"saint",
 "dep":"deportivo",
 "depor":"deportivo",
 "ath":"athletic"
};

function meaningful(s){
 return clean(s).split(" ").filter(x=>x&&!generic.has(x));
}

function teamNameSignature(s){
 return meaningful(s).join(" ");
}

function editDistance(a,b){
 let prev=Array.from({length:b.length+1},(_,i)=>i);

 for(let i=1;i<=a.length;i++){
  let curr=[i];

  for(let j=1;j<=b.length;j++){
   curr[j]=Math.min(
    curr[j-1]+1,
    prev[j]+1,
    prev[j-1]+(a[i-1]===b[j-1]?0:1)
   );
  }

  prev=curr;
 }

 return prev[b.length];
}

function phoneticWord(s){
 return s.toLowerCase()
 .replace(/ph/g,"f").replace(/ck/g,"k")
 .replace(/qu/g,"k").replace(/kh/g,"k")
 .replace(/gh/g,"g").replace(/sh/g,"s")
 .replace(/ch/g,"c").replace(/zh/g,"j")
 .replace(/th/g,"t").replace(/c(?=[eiy])/g,"s")
 .replace(/q/g,"k").replace(/(.)\1+/g,"$1");
}

function transliterationWord(s){
 return s.toLowerCase()
 .replace(/kh/g,"k").replace(/gh/g,"g")
 .replace(/dh/g,"d").replace(/th/g,"t")
 .replace(/sh/g,"s").replace(/ch/g,"c")
 .replace(/ou/g,"u").replace(/oo/g,"u")
 .replace(/aa/g,"a").replace(/ee/g,"i")
 .replace(/ii/g,"i").replace(/y/g,"i")
 .replace(/w/g,"u");
}

function acronym(words){
 return words.map(x=>x[0]).join("");
}

function canonicalToken(s){
 return abbreviations[s]||s;
}

function wordMatch(a,b){
 if(a===b)return "exact";

 if(canonicalToken(a)===canonicalToken(b)){
  return "known abbreviation";
 }

 if(phoneticWord(a)===phoneticWord(b)){
  return "pronunciation";
 }

 if(transliterationWord(a)===transliterationWord(b)){
  return "transliteration";
 }

 if(Math.min(a.length,b.length)>=5&&editDistance(a,b)===1){
  return "spelling";
 }

 const shorter=a.length<=b.length?a:b;
 const longer=a.length>b.length?a:b;

 if(shorter.length>=3&&longer.length>=6&&longer.startsWith(shorter)){
  return "abbreviation";
 }

 return "";
}

function matchAllWords(A,B){
 if(A.length!==B.length)return null;

 const used=new Set();
 const methods=[];

 function search(index){
  if(index===A.length)return true;

  for(let j=0;j<B.length;j++){
   if(used.has(j))continue;

   const method=wordMatch(A[index],B[j]);
   if(!method)continue;

   used.add(j);
   methods[index]=method;

   if(search(index+1))return true;

   used.delete(j);
   methods[index]=null;
  }

  return false;
 }

 return search(0)?methods.slice():null;
}

/*
Automatic team matching is deliberately strict.
Pronunciation, transliteration and spelling similarities
are review evidence, not automatic confirmation.
*/
function teamEvidence(a,b){
 const A=meaningful(a);
 const B=meaningful(b);

 if(!A.length||!B.length){
  return {
   valid:false,
   review:true,
   reason:"Missing or unusable team name"
  };
 }

 const fullA=A.join("");
 const fullB=B.join("");

 if(fullA===fullB){
  return {
   valid:true,
   review:false,
   reason:"Identical normalized team name",
   methods:["exact"]
  };
 }

 if(
  (A.length>1&&acronym(A)===fullB)||
  (B.length>1&&acronym(B)===fullA)
 ){
  return {
   valid:true,
   review:false,
   reason:"Full team initials match the expanded name",
   methods:["abbreviation"]
  };
 }

 const methods=matchAllWords(A,B);

 if(methods){
  const types=[...new Set(methods)];

  if(types.every(x=>x==="exact"||x==="known abbreviation")){
   return {
    valid:true,
    review:false,
    reason:"Recognised abbreviation and word correspondence",
    methods
   };
  }

  return {
   valid:false,
   review:true,
   reason:"Possible pronunciation, spelling or transliteration variation",
   methods
  };
 }

 let overlap=false;

 for(const wordA of A){
  for(const wordB of B){
   if(wordMatch(wordA,wordB)){
    overlap=true;
    break;
   }
  }

  if(overlap)break;
 }

 return {
  valid:false,
  review:true,
  reason:overlap
   ?"Partial name similarity — manual verification required"
   :"Different team names — identity not established"
 };
}

function compareTeams(a,b){
 const home=teamEvidence(a.home,b.home);
 const away=teamEvidence(a.away,b.away);

 return {
  home,
  away,
  valid:home.valid&&away.valid,
  review:home.review||away.review
 };
}

function getSport(event){
 const raw=
  event.sport_key||
  event.sport?.key||
  event.sport?.name||
  event.sport||
  event.competition_key||
  "";

 const key=String(raw).toLowerCase().trim();

 return SPORTS.find(s=>
  key===s||key.startsWith(s+"_")
 )||"";
}

const genericCompetitions=new Set([
 "football","soccer","basketball","american football",
 "baseball","cricket","ice hockey","hockey",
 "rugby league","rugby union","tennis","sport","sports",""
]);

function isGenericCompetition(value){
 return genericCompetitions.has(clean(value));
}

function humanizeCompetitionKey(key){
 let value=String(key||"").toLowerCase();

 value=value.replace(
  /^(american_football|baseball|basketball|cricket|ice_hockey|rugby_league|rugby_union|soccer|tennis)_/,
  ""
 );

 return value.replace(/[_-]+/g," ")
 .replace(/\b\w/g,c=>c.toUpperCase()).trim();
}

function getLeagueName(event){
 const competition=event.competition||{};
 const league=event.league||{};

 const candidates=[
  competition.name,
  event.competition_name,
  league.name,
  event.league_name
 ];

 for(const candidate of candidates){
  const value=String(candidate||"").trim();

  if(value&&!isGenericCompetition(value)){
   return value;
  }
 }

 const key=String(event.competition_key||"").trim();

 if(key&&!isGenericCompetition(key)){
  return humanizeCompetitionKey(key);
 }

 return "";
}

function getCountry(event){
 const country=
  event.country||
  event.competition?.country||
  event.league?.country||
  "";

 if(typeof country==="string")return country;

 if(typeof country==="object"){
  return String(country.name||country.code||"");
 }

 return "";
}

/*
Competition identity is retained for matching.
A missing league must never be treated as confirmed.
*/
function getCompetitionIdentity(event){
 const name=getLeagueName(event);

 if(name)return "name:"+clean(name);

 const key=String(event.competition_key||"").trim();

 if(key&&!isGenericCompetition(key)){
  return "key:"+clean(key);
 }

 return "";
}

/*
Historical feeds may use ISO timestamps or Unix timestamps.
Unix timestamps can be in seconds or milliseconds.
*/
function parseEventTimestamp(event){
 const candidates=[
  event.commence_time,
  event.fixture?.date,
  event.commenceTime,
  event.timestamp,
  event.start_time
 ];

 for(const value of candidates){
  if(value===undefined||value===null||value==="")continue;

  if(
   typeof value==="number"||
   (typeof value==="string"&&/^\d{10,13}$/.test(value.trim()))
  ){
   const number=Number(value);

   if(!Number.isFinite(number))continue;

   const milliseconds=
    Math.abs(number)<1000000000000
     ?number*1000
     :number;

   const parsed=new Date(milliseconds);

   if(Number.isFinite(parsed.getTime())){
    return parsed.getTime();
   }

   continue;
  }

  const parsed=Date.parse(String(value));

  if(Number.isFinite(parsed)){
   return parsed;
  }
 }

 return null;
}

/*
Unwrap a nested historical event if one is encountered.
The backend normally returns a flattened event, but this
also supports the nested event structure safely.
*/
function unwrapEvent(record){
 if(
  record&&
  record.event&&
  typeof record.event==="object"&&
  !Array.isArray(record.event)
 ){
  const nested=record.event;

  return {
   ...nested,
   ...record,
   bookmakers:
    Array.isArray(record.bookmakers)&&record.bookmakers.length
     ?record.bookmakers
     :Array.isArray(nested.bookmakers)
      ?nested.bookmakers
      :[]
  };
 }

 return record||{};
}

function getBookmakerRows(event){
 if(Array.isArray(event.bookmakers)&&event.bookmakers.length){
  return event.bookmakers;
 }

 if(
  event.event&&
  Array.isArray(event.event.bookmakers)
 ){
  return event.event.bookmakers;
 }

 return [];
}

function getTeamName(event,side){
 const direct=side==="home"
  ?event.home_team
  :event.away_team;

 const nested=side==="home"
  ?event.teams?.home
  :event.teams?.away;

 const alternate=side==="home"
  ?event.home
  :event.away;

 if(direct!==undefined&&direct!==null&&String(direct).trim()){
  return String(direct).trim();
 }

 if(nested&&typeof nested==="object"&&nested.name){
  return String(nested.name).trim();
 }

 if(typeof alternate==="string"){
  return alternate.trim();
 }

 if(alternate&&typeof alternate==="object"&&alternate.name){
  return String(alternate.name).trim();
 }

 return "";
}

/*
Fixture extraction does not require league metadata.
Missing league information is recorded for diagnostics.
The matching engine still requires confirmed league identity.
*/
function splitBookmakerFixtures(record,date,diagnostics){
 diagnostics.eventsSeen++;

 const event=unwrapEvent(record);

 const timestamp=parseEventTimestamp(event);

 if(timestamp===null){
  diagnostics.invalidTimestamp++;
  return [];
 }

 const eventDate=new Date(timestamp).toISOString().slice(0,10);

 if(eventDate!==date){
  diagnostics.dateMismatch++;
  return [];
 }

 const sport=getSport(event);

 if(!sport){
  diagnostics.missingSport++;
  return [];
 }

 const league=getLeagueName(event);
 const competitionId=getCompetitionIdentity(event);

 if(!league){
  diagnostics.missingLeague++;
 }

 if(!competitionId){
  diagnostics.missingCompetition++;
 }

 const home=getTeamName(event,"home");
 const away=getTeamName(event,"away");

 if(!home||!away){
  diagnostics.missingTeams++;
  return [];
 }

 const bookmakers=getBookmakerRows(event);

 if(!bookmakers.length){
  diagnostics.missingBookmakers++;
  return [];
 }

 const output=[];

 for(const bookmaker of bookmakers){
  const bookmakerKey=String(
   bookmaker.key||
   bookmaker.bookmaker_key||
   ""
  ).toLowerCase().trim();

  if(!SOURCES[bookmakerKey]){
   diagnostics.unrecognisedBookmakers++;
   continue;
  }

  output.push({
   id:String(event.id||event.event_id||""),
   home,
   away,
   timestamp,
   date,
   sport,
   league:league||"League information unavailable",
   leagueKnown:Boolean(league),
   competitionId,
   country:getCountry(event),
   source:bookmakerKey,
   sourceName:SOURCES[bookmakerKey]
  });

  diagnostics.extractedListings++;
 }

 return output;
}

/*
Strict fixture conditions:
- Same sport.
- Same confirmed league name.
- Same date.
- Exact kickoff timestamp.
- Different bookmakers.
- Both records must have usable competition identity.
*/
function sameConditions(a,b){
 const countryA=clean(a.country);
 const countryB=clean(b.country);

 return Boolean(a.competitionId)&&
  Boolean(b.competitionId)&&
  a.leagueKnown===true&&
  b.leagueKnown===true&&
  a.sport===b.sport&&
  clean(a.league)===clean(b.league)&&
  (!countryA||!countryB||countryA===countryB)&&
  a.date===b.date&&
  a.timestamp===b.timestamp&&
  a.source!==b.source;
}

function findPairs(fixtures){
 const verified=[];
 const potential=[];
 const review=[];
 const events=new Map();

 for(const fixture of fixtures){
  if(!fixture.id)continue;

  if(!events.has(fixture.id)){
   events.set(fixture.id,[]);
  }

  events.get(fixture.id).push(fixture);
 }

 /* Same OddsRelay event ID across both bookmakers. */
 for(const [eventId,rows] of events){
  const sporty=rows.find(x=>x.source==="sportybet_gh");
  const football=rows.find(x=>x.source==="footballcom_gh");

  if(!sporty||!football)continue;
  if(!sameConditions(sporty,football))continue;

  const names=compareTeams(sporty,football);

  verified.push({
   a:sporty,
   b:football,
   match:names,
   type:"Verified shared fixture"
  });
 }

 const sportyRows=fixtures.filter(x=>x.source==="sportybet_gh");
 const footballRows=fixtures.filter(x=>x.source==="footballcom_gh");
 const seen=new Set();

 /*
Different event IDs are compared separately.
Both home and away names must independently pass
before a candidate can become a potential name match.
*/
 for(const a of sportyRows){
  for(const b of footballRows){
   if(!a.id||!b.id||a.id===b.id)continue;
   if(!sameConditions(a,b))continue;

   const homeDifferent=
    teamNameSignature(a.home)!==teamNameSignature(b.home);

   const awayDifferent=
    teamNameSignature(a.away)!==teamNameSignature(b.away);

   if(!homeDifferent&&!awayDifferent)continue;

   const key=[a.id,b.id].sort().join("|");

   if(seen.has(key))continue;
   seen.add(key);

   const match=compareTeams(a,b);

   if(homeDifferent&&awayDifferent&&match.valid){
    potential.push({
     a,b,match,
     type:"Potential name match"
    });
   }else{
    review.push({
     a,b,match,
     type:"Needs review"
    });
   }
  }
 }

 return {verified,potential,review};
}

function clock(ms){
 return new Date(ms).toLocaleTimeString([],{
  hour:"2-digit",
  minute:"2-digit",
  hour12:false,
  timeZone:"Africa/Accra"
 })+" Ghana time";
}

function escapeHTML(s){
 return String(s).replace(/[&<>"']/g,c=>({
  "&":"&amp;",
  "<":"&lt;",
  ">":"&gt;",
  '"':"&quot;",
  "'":"&#39;"
 }[c]));
}

function renderPair(pair,index,type){
 const a=pair.a;
 const b=pair.b;
 const m=pair.match;

 const isVerified=type==="verified";

 const label=
  type==="verified"?"Verified shared fixture":
  type==="review"?"Needs review":
  "Potential name match";

 return `
 <article class="result">
  <span class="pill">${label}</span>
  <span class="pill">${escapeHTML(a.sport.replace(/_/g," "))}</span>
  <span class="pill">Same competition</span>
  <span class="pill">Exact kickoff</span>

  <div class="teams">${escapeHTML(a.home)} vs ${escapeHTML(a.away)}</div>
  <div class="meta">${escapeHTML(a.sourceName)} · ${escapeHTML(a.league)} · ${clock(a.timestamp)}</div>
  <div class="meta">Event ID: ${escapeHTML(a.id)}</div>

  <hr>

  <div class="teams">${escapeHTML(b.home)} vs ${escapeHTML(b.away)}</div>
  <div class="meta">${escapeHTML(b.sourceName)} · ${escapeHTML(b.league)} · ${clock(b.timestamp)}</div>
  <div class="meta">Event ID: ${escapeHTML(b.id)}</div>

  <div class="bars">
   <div class="bar">Home team evidence<b>${escapeHTML(m.home.reason)}</b></div>
   <div class="bar">Away team evidence<b>${escapeHTML(m.away.reason)}</b></div>
  </div>

  ${isVerified
   ?'<div class="small">Both bookmaker listings belong to the same OddsRelay event ID. This is not a name-variation match.</div>'
   :type==="review"
    ?'<div class="small">The fixture conditions match, but team identity has not been established. Manual verification is required.</div>'
    :'<div class="small">Both team names passed their independent checks. These are separate event records with different name representations.</div>'
  }

  <div class="actions">
   <button class="secondary" onclick="savePair('${type}',${index})">Save pair</button>
  </div>
 </article>`;
}

function savePair(type,index){
 const list=
  type==="verified"?currentVerified:
  type==="review"?currentReview:
  currentPairs;

 const pair=list[index];

 if(!pair)return;

 const saved=savedPairs();

 const key=[
  type,
  pair.a.source,
  pair.b.source,
  pair.a.id,
  pair.b.id,
  pair.a.competitionId,
  pair.a.home,
  pair.a.away,
  pair.a.timestamp
 ].join("|");

 if(saved.some(x=>x.key===key)){
  alert("This pair is already saved.");
  return;
 }

 saved.unshift({
  key,
  type,
  a:pair.a,
  b:pair.b,
  match:pair.match,
  savedAt:new Date().toISOString()
 });

 localStorage.setItem("siawSavedPairs",JSON.stringify(saved));
 updateSavedCount();

 alert("Pair saved.");
}

function savedLabel(type){
 if(type==="verified")return "Verified shared fixture";
 if(type==="review")return "Needs review";
 return "Potential name match";
}

function renderSaved(){
 const saved=savedPairs();

 $("savedResults").classList.remove("hidden");

 $("savedResults").innerHTML=saved.length
  ?saved.map((p,i)=>`
   <article class="result">
    <span class="pill">${savedLabel(p.type)}</span>
    <div class="teams">${escapeHTML(p.a.home)} vs ${escapeHTML(p.a.away)}</div>
    <div class="meta">${escapeHTML(p.a.sourceName)} · ${escapeHTML(p.a.league)} · ${clock(p.a.timestamp)}</div>
    <hr>
    <div class="teams">${escapeHTML(p.b.home)} vs ${escapeHTML(p.b.away)}</div>
    <div class="meta">${escapeHTML(p.b.sourceName)} · ${escapeHTML(p.b.league)} · ${clock(p.b.timestamp)}</div>
    <button class="secondary" onclick="removeSaved(${i})">Remove saved pair</button>
   </article>
  `).join("")
  :'<div class="empty">No saved pairs yet.</div>';
}

function removeSaved(index){
 const saved=savedPairs();

 saved.splice(index,1);

 localStorage.setItem("siawSavedPairs",JSON.stringify(saved));

 updateSavedCount();
 renderSaved();
}

$("showSaved").addEventListener("click",renderSaved);

function renderFixtures(fixtures){
 $("fixtureList").innerHTML=fixtures.length
  ?fixtures.map(f=>`
   <div style="padding:8px 0;border-bottom:1px solid #263550">
    <b>${escapeHTML(f.home)} vs ${escapeHTML(f.away)}</b>
    <div class="meta">${escapeHTML(f.sourceName)} · ${escapeHTML(f.sport)} · ${escapeHTML(f.league)} · ${clock(f.timestamp)}</div>
    <div class="meta">Event ID: ${escapeHTML(f.id)}</div>
   </div>
  `).join("")
  :"No fixtures returned.";
}

function selectedSports(){
 const checked=[
  ...document.querySelectorAll("#sportOptions input:checked")
 ].map(x=>x.value);

 if(checked.includes("all")||checked.length===0){
  return SPORTS;
 }

 return checked.filter(x=>SPORTS.includes(x));
}

document.querySelectorAll("#sportOptions input").forEach(input=>{
 input.addEventListener("change",()=>{
  const all=document.querySelector('#sportOptions input[value="all"]');

  if(input.value==="all"&&input.checked){
   document.querySelectorAll("#sportOptions input").forEach(x=>{
    if(x.value!=="all")x.checked=false;
   });
  }else if(input.value!=="all"&&input.checked){
   all.checked=false;
  }

  const others=[
   ...document.querySelectorAll("#sportOptions input")
  ].filter(x=>x.value!=="all");

  if(!others.some(x=>x.checked)){
   all.checked=true;
  }
 });
});

function showDiagnostics(d){
 $("diagnosticPanel").classList.remove("hidden");

 $("diagnosticResults").innerHTML=`
  <div>Events examined: <b>${d.eventsSeen}</b></div>
  <div>Bookmaker listings extracted: <b>${d.extractedListings}</b></div>
  <div>Invalid or missing kickoff times: <b>${d.invalidTimestamp}</b></div>
  <div>Different calendar dates: <b>${d.dateMismatch}</b></div>
  <div>Unrecognised sports: <b>${d.missingSport}</b></div>
  <div>Missing home or away teams: <b>${d.missingTeams}</b></div>
  <div>Events without bookmaker arrays: <b>${d.missingBookmakers}</b></div>
  <div>Unrecognised bookmaker keys: <b>${d.unrecognisedBookmakers}</b></div>
  <div>Missing league names: <b>${d.missingLeague}</b></div>
  <div>Missing competition identities: <b>${d.missingCompetition}</b></div>
 `;
}

async function scan(){
 const date=$("scanDate").value;
 const bookmakerChoice=$("bookmakerSelect").value;

 if(!date){
  $("status").textContent="Please choose a date.";
  return;
 }

 const sports=selectedSports();

 $("scanBtn").disabled=true;

 $("status").textContent="Loading selected bookmaker fixtures from OddsRelay...";

 $("diagnosticPanel").classList.add("hidden");

 $("results").innerHTML='<div class="empty">Checking name variations and fixture conditions...</div>';
 $("verifiedResults").innerHTML='<div class="empty">Checking shared bookmaker listings...</div>';
 $("reviewResults").innerHTML='<div class="empty">Checking uncertain similarities...</div>';

 try{
  const response=await fetch(
   `${ENDPOINT}?date=${encodeURIComponent(date)}&bookmaker=${encodeURIComponent(bookmakerChoice)}`,
   {cache:"no-store"}
  );

  const data=await response.json();

  if(!response.ok){
   throw new Error(data.error||"Fixture service returned HTTP "+response.status);
  }

  const events=Array.isArray(data.response)
   ?data.response
   :Array.isArray(data.data)
    ?data.data
    :Array.isArray(data.events)
     ?data.events
     :null;

  if(!events){
   throw new Error("OddsRelay response format was not recognised.");
  }

  const selectedEvents=events.filter(event=>
   sports.includes(getSport(unwrapEvent(event)))
  );

  const diagnostics={
   eventsSeen:0,
   invalidTimestamp:0,
   dateMismatch:0,
   missingSport:0,
   missingTeams:0,
   missingBookmakers:0,
   unrecognisedBookmakers:0,
   missingLeague:0,
   missingCompetition:0,
   extractedListings:0
  };

  currentFixtures=selectedEvents.flatMap(event=>
   splitBookmakerFixtures(event,date,diagnostics)
  );

  $("fixtureCount").textContent=currentFixtures.length;

  renderFixtures(currentFixtures);
  showDiagnostics(diagnostics);

  if(bookmakerChoice==="both"){
   const matches=findPairs(currentFixtures);

   currentVerified=matches.verified;
   currentPairs=matches.potential;
   currentReview=matches.review;

   $("pairCount").textContent=
    currentVerified.length+currentPairs.length;

   $("verifiedSection").classList.remove("hidden");
   $("potentialSection").classList.remove("hidden");
   $("reviewSection").classList.remove("hidden");

   $("verifiedResults").innerHTML=currentVerified.length
    ?currentVerified.map((p,i)=>renderPair(p,i,"verified")).join("")
    :'<div class="empty">No shared bookmaker listings found.</div>';

   $("results").innerHTML=currentPairs.length
    ?currentPairs.map((p,i)=>renderPair(p,i,"potential")).join("")
    :'<div class="empty">No qualifying name-variation matches found.</div>';

   $("reviewResults").innerHTML=currentReview.length
    ?currentReview.map((p,i)=>renderPair(p,i,"review")).join("")
    :'<div class="empty">No uncertain similarities found.</div>';

  }else{
   currentVerified=[];
   currentPairs=[];
   currentReview=[];

   $("pairCount").textContent="0";

   $("verifiedSection").classList.add("hidden");
   $("potentialSection").classList.add("hidden");
   $("reviewSection").classList.add("hidden");
  }

  const pages=data.pagesLoaded
   ?` · ${data.pagesLoaded} pages loaded`
   :"";

  const complete=data.complete===false
   ?" · More pages may remain"
   :"";

  const bookmakerName=bookmakerChoice==="both"
   ?"Both bookmakers"
   :SOURCES[bookmakerChoice];

  const backendCounts=data.bookmakerCounts||{};

  const backendNote=
   ` · Backend listings: SportyBet ${Number(backendCounts.sportybet_gh||0)}, Football.com ${Number(backendCounts.footballcom_gh||0)}`;

  const diagnosticNote=
   ` · Extracted ${diagnostics.extractedListings} listings; `+
   `${diagnostics.invalidTimestamp} invalid times; `+
   `${diagnostics.dateMismatch} date mismatches; `+
   `${diagnostics.missingTeams} missing teams; `+
   `${diagnostics.missingBookmakers} without bookmaker arrays; `+
   `${diagnostics.unrecognisedBookmakers} unknown bookmaker keys; `+
   `${diagnostics.missingLeague} missing leagues; `+
   `${diagnostics.missingCompetition} missing competition identities.`;

  if(bookmakerChoice==="both"){
   $("status").textContent=
    `Scan complete. ${selectedEvents.length} events checked across ${sports.length} selected sport(s). ${currentFixtures.length} bookmaker listings. ${currentVerified.length} shared listings, ${currentPairs.length} potential name matches and ${currentReview.length} requiring review.${pages}${complete}${backendNote}${diagnosticNote}`;
  }else{
   $("status").textContent=
    `Scan complete. ${bookmakerName} only. ${selectedEvents.length} events checked across ${sports.length} selected sport(s). ${currentFixtures.length} fixtures loaded. Cross-bookmaker comparison was not performed.${pages}${complete}${backendNote}${diagnosticNote}`;
  }

 }catch(error){
  $("status").textContent="Could not complete scan: "+error.message;

  $("results").innerHTML=
   '<div class="empty">Please check the connection and try again. Send me the error if the problem continues.</div>';

 }finally{
  $("scanBtn").disabled=false;
 }
}

$("scanBtn").addEventListener("click",scan);
</script>

</body>
</html>
