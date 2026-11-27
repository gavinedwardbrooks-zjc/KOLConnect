"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const campaign = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");
const i18n = fs.readFileSync(path.join(root, "webapp", "i18n.js"), "utf8");

assert.match(html, /id="content-submission-file"[^>]*hidden/);
assert.match(html, /id="content-submission-file"[^>]*accept="image\/\*,\.pdf,\.txt,\.md,\.doc,\.docx,\.csv"/);
assert.doesNotMatch(html, /id="content-submission-file"[^>]*accept="[^"]*video/);
assert.match(html, /id="content-submission-add-file"/);
assert.match(html, /id="content-submission-link"/);
assert.match(html, /id="content-submission-add-link"/);
assert.match(html, /id="content-submission-pending-list"/);
assert.match(html, /id="content-submission-reference-hint"/);
assert.match(html, /data-i18n="campaignDetailSubmissionUploadHint"/);
assert.match(html, /单个不超过 8MB/);
assert.match(html, /待提交列表/);
assert.match(html, /不是大模型审稿/);
assert.match(html, /也不会改人工审核状态/);

assert.match(campaign, /function reviewStatusLabel\(/);
assert.match(campaign, /function unwrapAiReview\(/);
assert.match(campaign, /result\.ai_review/);
assert.match(campaign, /function firstPassResultCopy\(/);
assert.match(campaign, /campaignDetailMissingContentReference/);
assert.match(campaign, /campaignDetailFirstPassNoRules/);
assert.match(campaign, /campaignDetailFirstPassBriefMissing/);
assert.match(campaign, /pendingSubmissionAttachments/);
assert.match(campaign, /addPendingSubmissionLink/);
assert.match(campaign, /content-submission-add-link/);
assert.match(campaign, /content-submission-file", "change"/);
assert.doesNotMatch(campaign, /reference\.textContent = refText \|\| "--"/);
assert.match(campaign, /8 \* 1024 \* 1024/);
assert.match(campaign, /isRejectedVideoFile/);
assert.doesNotMatch(campaign, /accept\s*=\s*"[^"]*video/);

for (const key of [
  "campaignDetailMissingContentReference",
  "campaignDetailSubmissionUploadHint",
  "campaignDetailContentReferenceHint",
  "campaignDetailVideoDraftHint",
  "campaignDetailPendingSubmissionItems",
  "campaignDetailAttachmentTooLarge",
  "campaignDetailVideoFileNotAllowed",
  "campaignDetailFirstPassBriefMissing",
  "campaignDetailFirstPassNoRules",
  "campaignDetailRulesFirstPassHint",
  "campaignDetailReviewApproved",
  "campaignDetailReviewChangesRequested",
  "campaignDetailReviewRejected",
]) {
  const matches = i18n.match(new RegExp(`${key}:`, "g")) || [];
  assert.equal(matches.length, 2, `${key} should exist in zh and en`);
}

assert.match(i18n, /未填写内容或链接引用/);
assert.match(i18n, /No content or link reference was provided/);
assert.match(i18n, /尚未填写人工审核备注/);
assert.doesNotMatch(i18n, /AI 一审：未配置（不影响人工审核）/);
assert.match(i18n, /不是大模型审稿/);
assert.match(i18n, /当前 Brief 没有「必须包含」或「禁止表达」规则/);

console.log("batch 12 UI: OK");
