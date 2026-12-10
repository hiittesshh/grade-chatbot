// Puppeteer is only for local browser tests: don't download Chrome on servers (Railway, CI).
module.exports = {
  skipDownload: Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.CI),
};
