# Expense tracker

A small app for typing in everyday expenses in Thai baht, by category: food, gas, phone bill, gym and others.

It is a static site with no build step. Hosted on GitHub Pages, it can be added to a phone's home screen and works offline. You can also open `index.html` straight from disk.

Expenses are saved only in the browser you use, on that device. Clearing the browser's data deletes them.

## Test

With Playwright and Chromium available, run `node test.js` for the app and `node test-offline.js` for installing and offline use.
