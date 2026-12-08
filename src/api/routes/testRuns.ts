import express from 'express';
const router = express.Router();

import * as testRuns from '../../helpers/testRuns';

const sendError = (res, error, status = 400) => {
  const message = (error && error.message) || String(error);
  res.status(status).send({ error: message });
};

// Every recorded run, newest first
router.get('/', (req, res) => {
  testRuns.list()
    .then(runs => res.send(runs))
    .catch(error => sendError(res, error, 500));
});

// Start a test run over a folder view: the flows the view's filters matched,
// executed one by one. { environment, folder, view, files }
router.post('/', (req, res) => {
  testRuns.startFolderRun({
    files: req.body.files,
    folder: req.body.folder,
    view: req.body.view,
    environment: req.body.environment,
    io: req.app.get('io')
  })
    .then(run => res.send({ run }))
    .catch(error => sendError(res, error));
});

// One run's summary (run.json)
router.get('/:id', (req, res) => {
  testRuns.get(req.params.id)
    .then(run => res.send(run))
    .catch(error => sendError(res, error, 404));
});

// One run's standalone HTML report, rebuilt on the fly for runs recorded
// before reports existed
router.get('/:id/report', (req, res) => {
  testRuns.report(req.params.id)
    .then(html => res.type('html').send(html))
    .catch(error => sendError(res, error, 404));
});

// One stored flow copy of a run, with its step results. ?path=
router.get('/:id/flow', (req, res) => {
  testRuns.getFlow(req.params.id, String(req.query.path ?? ''))
    .then(flow => res.send(flow))
    .catch(error => sendError(res, error, 404));
});

// One screenshot or recording of a run, while it runs or long after. The
// address is the attachment's own `path` under the run -- so report.html,
// served next door at /:id/report, reaches its pictures with the very
// relative links that work when it is opened from the run folder.
//
// The file is sent from the run folder as its root: a context may well live
// under a dot directory, and only the part below the root is looked at for
// one. Ranges are answered, which is what lets a video be scrubbed.
router.get('/:id/attachments/*file', (req, res) => {
  const segments = ([] as string[]).concat((req.params as Record<string, any>).file || []);

  testRuns.attachment(req.params.id, ['attachments', ...segments])
    .then(found => {
      res.sendFile(found.path, {
        root: found.root,
        headers: {
          'Content-Type': found.contentType,
          // What the extension says is what it is: nothing here is a page
          'X-Content-Type-Options': 'nosniff'
        }
      }, (error) => {
        // Somebody closing a video half way is an error too, with nothing
        // left to answer
        if (error && !res.headersSent) { sendError(res, new Error('Attachment not found'), 404); }
      });
    })
    .catch(error => sendError(res, error, 404));
});

export default router;
