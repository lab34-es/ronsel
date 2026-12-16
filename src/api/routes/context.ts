import express from 'express';
const router = express.Router();

import * as context from '../../helpers/context';
import * as files from '../../helpers/contextFiles';

const sendError = (res, error, status = 400) => {
  const message = (error && error.message) || String(error);
  res.status(status).send({ error: message });
};

// The explorer's failures, by what they mean: a name that is taken is a
// conflict, a file that is gone is not found, and the rest -- a path outside
// the context, a folder where a file was expected -- is a bad request.
const sendFileError = (res, error) => {
  const message = (error && error.message) || String(error);
  let status = 400;
  if (error && error.code === 'EEXISTS') { status = 409; }
  else if (/not found/i.test(message)) { status = 404; }
  res.status(status).send({ error: message });
};

// The context directory and, when it is one, its git repository:
// { path, name, custom, git: { branch, upstream, ahead, behind, remote, changes } }
router.get('/', (req, res) => {
  context.info()
    .then(info => res.send(info))
    .catch(error => sendError(res, error, 500));
});

// Bring the context directory up to date with its remote
router.post('/git/pull', (req, res) => {
  context.pull()
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendError(res, error));
});

// Commit what changed in the context directory. { message, paths? }
router.post('/git/commit', (req, res) => {
  context.commit({ message: req.body.message, paths: req.body.paths })
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendError(res, error));
});

// Publish the commits of the current branch
router.post('/git/push', (req, res) => {
  context.push()
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendError(res, error));
});

// The branches to choose from: local ones, and the ones only a remote has
// { current, local: [...], remote: [...] }
router.get('/git/branches', (req, res) => {
  context.branches()
    .then(result => res.send(result))
    .catch(error => sendError(res, error, 500));
});

// Switch branches. { branch, create?, from? }
router.post('/git/checkout', (req, res) => {
  context.checkout({
    branch: req.body.branch,
    create: req.body.create,
    from: req.body.from
  })
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendError(res, error));
});

// Update the remote-tracking branches, without touching the working copy
router.post('/git/fetch', (req, res) => {
  context.fetch()
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendError(res, error));
});

// One file against HEAD, for the diff view. ?path=<context-relative path>
// { path, status, from, original, modified, binary }
router.get('/git/diff', (req, res) => {
  context.diff(String(req.query.path || ''))
    .then(result => res.send(result))
    .catch(error => sendError(res, error));
});

// The file explorer. Every path below is relative to the context directory.

// What is directly inside one or more directories: ?path=&path=flows
// { directories: { '': [{ name, path, type, ignored, link }], flows: [...] } }
router.get('/files', (req, res) => {
  files.list(req.query.path)
    .then(directories => res.send({ directories }))
    .catch(error => sendFileError(res, error));
});

// One file, for the editor. ?path=flows/login.md
// { path, size, content, binary, tooLarge }
router.get('/files/content', (req, res) => {
  files.read(req.query.path)
    .then(file => res.send(file))
    .catch(error => sendFileError(res, error));
});

// Save a file. { path, content }
router.put('/files/content', (req, res) => {
  files.write(req.body.path, req.body.content)
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendFileError(res, error));
});

// Create a file or a folder, failing when the path is taken.
// { path, type: 'file' | 'folder', content? }
router.post('/files', (req, res) => {
  files.create(req.body.path, { type: req.body.type, content: req.body.content })
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendFileError(res, error));
});

// Rename or move a file or a folder. { from, to }
router.post('/files/rename', (req, res) => {
  files.rename(req.body.from, req.body.to)
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendFileError(res, error));
});

// Copy a file or a folder next to itself. { path } -> { path: the copy's }
router.post('/files/duplicate', (req, res) => {
  files.duplicate(req.body.path)
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendFileError(res, error));
});

// Delete a file, or a folder and everything in it. ?path= or { path }
router.delete('/files', (req, res) => {
  files.remove(req.query.path || req.body.path)
    .then(result => res.send({ success: true, ...result }))
    .catch(error => sendFileError(res, error));
});

export default router;
