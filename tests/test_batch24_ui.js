"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const styles = read("webapp/styles.css");
const library = read("webapp/pages/creator-library.js");
const detail = read("webapp/pages/creator-library-detail.js");

const tableHtml = html.slice(
  html.indexOf('id="creator-library-table-wrap"'),
  html.indexOf('id="creator-library-empty"'),
);
const filterHtml = html.slice(
  html.indexOf('id="creator-library-level"') >= 0
    ? html.indexOf("creator-library-filters") >= 0
      ? html.indexOf("creator-library-filters")
      : html.indexOf('data-page="creator-library"')
    : html.indexOf('data-page="creator-library"'),
  html.indexOf('id="creator-library-table-wrap"'),
);

const hiddenTableHeaders = [
  "creatorLibraryInsightLevel",
  "creatorLibraryFollowerChange",
  "creatorLibraryMedianViewChange",
  "creatorLibraryScoreChange",
  "creatorLibraryLatestAnalysis",
  "creatorLibraryCurrentStatus",
];
for (const key of hiddenTableHeaders) {
  assert.doesNotMatch(tableHtml, new RegExp(`data-i18n="${key}"`));
}

for (const key of [
  "creatorLibrarySelect",
  "creatorLibraryCreatorName",
  "commonPlatform",
  "creatorLibraryProfileUrl",
  "creatorLibraryEmail",
  "creatorLibraryFollowerCount",
  "creatorLibraryContentCategory",
  "creatorLibraryAverageViews",
  "creatorLibraryMedianViews",
  "creatorLibraryDataUpdated",
  "commonActions",
]) {
  assert.match(tableHtml, new RegExp(`data-i18n="${key}"`));
}
assert.match(tableHtml, />Agency</);

assert.match(filterHtml, /data-i18n="creatorLibraryInsightLevel"/);
assert.match(filterHtml, /data-i18n="creatorLibraryCurrentStatus"/);

const renderTableFn = library.slice(
  library.indexOf("function renderTable"),
  library.indexOf("function render()"),
);
assert.doesNotMatch(renderTableFn, /insight_level/);
assert.doesNotMatch(renderTableFn, /formatTrend/);
assert.doesNotMatch(renderTableFn, /last_analysis_time/);
assert.doesNotMatch(renderTableFn, /analysis_time/);
assert.doesNotMatch(renderTableFn, /creatorStatusId/);
assert.doesNotMatch(renderTableFn, /creatorLibraryCurrentStatus/);
assert.match(renderTableFn, /average_views/);
assert.match(renderTableFn, /median_views/);
assert.match(renderTableFn, /data_updated_at/);
assert.match(renderTableFn, /content_category/);
assert.match(renderTableFn, /agency_name/);

const renderCardsFn = library.slice(
  library.indexOf("function renderCards"),
  library.indexOf("function renderTable"),
);
assert.match(renderCardsFn, /insight_level/);
assert.match(renderCardsFn, /record\.status/);
assert.match(renderCardsFn, /insightLabel/);
assert.match(renderCardsFn, /agency_name/);
assert.match(renderCardsFn, /createCardMetadata\("Agency"/);

assert.match(detail, /creator-library-basic/);
assert.match(detail, /analyzedAt/);
assert.match(detail, /creatorFieldAgency/);
assert.match(detail, /agency_name/);
assert.doesNotMatch(library, /function handleStatusChange/);
assert.match(styles, /\.creator-library-table\s*\{\s*min-width:\s*1180px;/);
assert.doesNotMatch(styles, /min-width:\s*1450px/);
