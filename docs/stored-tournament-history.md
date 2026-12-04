# Saved tournament history

MEMPoker can save a completed session's hand history to an unlisted page at
`/history/<random-id>`. The page contains the readable hand history and offers
text and JSON downloads. The underlying JSON export removes opponents' mucked
cards; only the hero's cards and cards shown at showdown are retained.

## Vercel setup

1. Open the MEMPoker project in Vercel.
2. Go to **Storage** and create a **Blob** store with **Public** access.
3. Connect the store to this Vercel project and enable the Production and Preview
   environments as appropriate. Vercel should add `BLOB_READ_WRITE_TOKEN`
   automatically.
4. Redeploy the branch.

The app stores each export as a JSON blob at a path containing a cryptographically
random identifier. The history page is not listed or linked from the site, and
its page metadata tells search engines not to index it. Anyone who has the full
URL can view it, so do not treat an unlisted link as private.

Exports are limited to 3.5 MB. If the Blob store is not connected, the app keeps
the existing clipboard and file-download exports available and shows an error
when saving a page.
