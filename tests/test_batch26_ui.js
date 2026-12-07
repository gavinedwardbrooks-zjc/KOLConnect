const fs = require("fs");
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..");
const detail = fs.readFileSync(path.join(root, "webapp/pages/creator-library-detail.js"), "utf8");
const app = fs.readFileSync(path.join(root, "webapp/app.js"), "utf8");
const index = fs.readFileSync(path.join(root, "webapp/index.html"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "chrome_extension/manifest.json"), "utf8"));
const schema = fs.readFileSync(path.join(root, "chrome_extension/core/schema.js"), "utf8");
const floating = fs.readFileSync(path.join(root, "chrome_extension/content/floating_assistant.js"), "utf8");
const agencies = fs.readFileSync(path.join(root, "webapp/pages/agencies.js"), "utf8");

assert.equal(manifest.version, "2.0.2");
assert.equal(manifest.version_name, "KOLConnect v2.0.2");
assert.match(schema, /EXTENSION_VERSION = "v2\.0\.2"/);
assert.match(floating, /KOLConnect v2\.0\.2/);
assert.match(floating, /未选择 Agency：添加后仍可在达人编辑或 Agency 详情中关联/);
assert.match(agencies, /agency-creator-link-open/);
assert.match(agencies, /openAgencyLinkModal/);
assert.match(index, /agency-link-creators-modal/);
assert.match(index, /creator-account-rescrape-wrap/);
assert.match(detail, /accountNeedsProfileScrape/);
assert.match(detail, /creatorFieldFollowersWithPlatform/);
assert.match(detail, /creatorFieldBioWithPlatform/);
assert.match(detail, /presentMetric/);
assert.match(detail, /rescrape-profile/);
assert.match(app, /reviewInsightHits/);
assert.match(app, /reviewNeedsProfileRescrape/);
assert.match(app, /reviewRescrapeProfile/);
assert.match(detail, /creatorFieldAgency/);

console.log("test_batch26_ui.js passed");
