# Expense tracker

A small app for typing in everyday expenses in Thai baht, by category: food, gas, phone bill, gym and others.

It is a static site with no build step. Hosted on GitHub Pages, it can be added to a phone's home screen and works offline. You can also open `index.html` straight from disk.

Expenses are saved only in the browser you use, on that device. Clearing the browser's data deletes them, so use **Save a copy** to keep a backup and **Restore** to load it.

With a GitHub access key, the app also saves a copy to the private `expenses-data` repo after every change. The key stays on the device. This is a backup for one phone, not live syncing between devices.

## Test

With Playwright and Chromium available, run `node test.js` for the app `node test-offline.js` for installing and offline use, and `node test-github.js` for the GitHub backup, which it runs against a stand-in.
