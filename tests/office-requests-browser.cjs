const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
fs.mkdirSync("work/npm-cache", { recursive: true });
fs.mkdirSync("outputs/eoffice", { recursive: true });
fs.writeFileSync(
  "work/npm-cache/office-preview.html",
  `<html><body><div id="root"></div><script type="module">import React from 'react';import {createRoot} from 'react-dom/client';import {OfficeRequests} from '/src/OfficeRequests.tsx';import {emptyMember} from '/src/data.ts';import '/src/styles.css';createRoot(document.getElementById('root')).render(React.createElement('main',{className:'mx-auto max-w-6xl p-6'},React.createElement(OfficeRequests,{member:{...emptyMember,id:'office-qa'}})));</script></body></html>`,
);
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1100 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:5174/work/npm-cache/office-preview.html");
    await page.getByRole("button", { name: /Mental Health Days/ }).click();
    assert.equal(
      await page
        .locator('textarea, input[type="file"], input[type="text"]')
        .count(),
      0,
    );
    await page.getByLabel("Start date").fill("2026-11-10");
    await page.getByLabel("End date").fill("2026-11-12");
    await page
      .getByText("3 calendar days (both dates included)", { exact: false })
      .waitFor();
    assert.ok(
      await page
        .getByRole("button", { name: "Submit for review" })
        .isDisabled(),
    );
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.getByRole("status").waitFor();
    await page.screenshot({
      path: "outputs/eoffice/mental-desktop.png",
      fullPage: true,
    });
    await page.reload();
    await page.getByRole("button", { name: /Continue draft/ }).click();
    assert.equal(
      await page.getByLabel("Start date").inputValue(),
      "2026-11-10",
    );
    await page.getByRole("button", { name: /Sick Leave Rest/ }).click();
    await page
      .getByText("Medical certificate", { exact: false })
      .first()
      .waitFor();
    assert.doesNotMatch(
      await page.locator("main").innerText(),
      /1€|€1|1 euro/i,
    );
    await page.screenshot({
      path: "outputs/eoffice/sick-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: "outputs/eoffice/sick-mobile.png",
      fullPage: true,
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      "Office UI: calendar days, private mental-health form, draft recovery, disabled submission, sick certificate control and mobile layout passed.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
