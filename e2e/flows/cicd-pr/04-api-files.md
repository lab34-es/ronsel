---
title: The API is a file explorer
description: List the context directory, then create, read, save, duplicate, rename and delete in it.
---

# The API is a file explorer

This is what the **Files** view of the sidebar does. It knows the context
only as a folder: every directory and file in it, whatever it is for. Every
path is relative to the context directory, and none of them may leave it.

Everything this flow creates lives in one folder of its own, and the last
step deletes it: the context is left as it was found.

## Listing

```step
application: ronsel-api
method: get
description: With no path, the context directory itself is listed, folders first
parameters:
  params:
    path: /api/context/files
test:
  status: 200
  body:
    directories: "$expr: ['applications', 'flows'].every(name => value[''].some(entry => entry.name === name && entry.type === 'folder' && entry.path === name)) && value[''].findIndex(entry => entry.type === 'file') > value[''].findIndex(entry => entry.name === 'flows')"
```

```step
application: ronsel-api
method: get
description: A folder is listed by its path, and only what is directly inside it
parameters:
  params:
    path: /api/context/files
  query:
    path: flows/examples
test:
  status: 200
  body:
    directories: "$expr: value['flows/examples'].some(entry => entry.path === 'flows/examples/01-welcome.md' && entry.type === 'file' && entry.ignored === false) && value[''] === undefined"
```

```step
application: ronsel-api
method: get
description: A folder that is not there is missing from the answer, not an error
parameters:
  params:
    path: /api/context/files
  query:
    path: nowhere
test:
  status: 200
  body:
    directories: "$expr: Object.keys(value).length === 0"
```

```step
application: ronsel-api
method: get
description: Nothing above the context directory is ever listed
parameters:
  params:
    path: /api/context/files
  query:
    path: ../
test:
  status: 400
```

## Creating

```step
application: ronsel-api
method: post
description: A folder is created, with the folders on the way to it
parameters:
  params:
    path: /api/context/files
  body:
    path: explorer-e2e/notes
    type: folder
test:
  status: 200
  body:
    success: true
    path: explorer-e2e/notes
    type: folder
```

```step
application: ronsel-api
method: post
description: A file is created with its content
parameters:
  params:
    path: /api/context/files
  body:
    path: explorer-e2e/notes/todo.md
    type: file
    content: "# To do\n"
test:
  status: 200
  body:
    path: explorer-e2e/notes/todo.md
    type: file
```

```step
application: ronsel-api
method: post
description: Creating over something that exists is a conflict
parameters:
  params:
    path: /api/context/files
  body:
    path: explorer-e2e/notes/todo.md
    type: file
    content: "# Not this one\n"
test:
  status: 409
```

## Reading and saving

```step
application: ronsel-api
method: get
description: The file is read back as it was written
parameters:
  params:
    path: /api/context/files/content
  query:
    path: explorer-e2e/notes/todo.md
test:
  status: 200
  body:
    path: explorer-e2e/notes/todo.md
    content: "# To do\n"
    binary: false
    tooLarge: false
```

```step
application: ronsel-api
method: put
description: Saving replaces what is on disk
parameters:
  params:
    path: /api/context/files/content
  body:
    path: explorer-e2e/notes/todo.md
    content: "# Done\n"
test:
  status: 200
  body:
    success: true
```

```step
application: ronsel-api
method: get
description: A folder is not a file, and reading it says so
parameters:
  params:
    path: /api/context/files/content
  query:
    path: explorer-e2e/notes
test:
  status: 400
```

```step
application: ronsel-api
method: get
description: A file that is not there is not found
parameters:
  params:
    path: /api/context/files/content
  query:
    path: explorer-e2e/nowhere.md
test:
  status: 404
```

## Duplicating and renaming

```step
application: ronsel-api
method: post
description: A copy lands next to the original, under the name editors give copies
parameters:
  params:
    path: /api/context/files/duplicate
  body:
    path: explorer-e2e/notes/todo.md
test:
  status: 200
  body:
    path: explorer-e2e/notes/todo copy.md
    type: file
```

```step
application: ronsel-api
method: post
description: Renaming a folder takes everything in it along
parameters:
  params:
    path: /api/context/files/rename
  body:
    from: explorer-e2e/notes
    to: explorer-e2e/archive
test:
  status: 200
  body:
    path: explorer-e2e/archive
    previousPath: explorer-e2e/notes
```

```step
application: ronsel-api
method: get
description: Both files are under the new name, the copy with what was saved
parameters:
  params:
    path: /api/context/files/content
  query:
    path: explorer-e2e/archive/todo copy.md
test:
  status: 200
  body:
    content: "# Done\n"
```

```step
application: ronsel-api
method: post
description: Renaming onto a name that is taken is a conflict
parameters:
  params:
    path: /api/context/files/rename
  body:
    from: explorer-e2e/archive/todo copy.md
    to: explorer-e2e/archive/todo.md
test:
  status: 409
```

## Deleting

```step
application: ronsel-api
method: del
description: The context directory itself cannot be deleted
parameters:
  params:
    path: /api/context/files
test:
  status: 400
```

```step
application: ronsel-api
method: del
description: A folder is deleted with everything in it
parameters:
  params:
    path: /api/context/files
  query:
    path: explorer-e2e
test:
  status: 200
  body:
    success: true
    path: explorer-e2e
```

```step
application: ronsel-api
method: get
description: And the context is as it was found
parameters:
  params:
    path: /api/context/files
test:
  status: 200
  body:
    directories: "$expr: !value[''].some(entry => entry.name === 'explorer-e2e')"
```
