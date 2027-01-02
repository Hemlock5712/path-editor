---
title: Auto file
description: Every key of an auto.json file.
sidebar:
  order: 2
---

An auto file holds one [auto](/guides/autos/). The editor writes `<name>.auto.json` into `deploy/paths/`, beside the paths, and `Myelin.load` reads every one at boot.

## An example

```json
{
  "schema": 1,
  "steps": [
    { "command": "shoot" },
    { "path": "ToMiddle" },
    { "path": "MiddleToScore" },
    { "command": "shoot" }
  ]
}
```

## The keys

| Key | Type | Meaning |
| --- | --- | --- |
| `schema` | number | `1`. Any other number fails at boot. |
| `resetPose` | true or false | Whether the auto starts by setting the robot's pose to where its first path starts. Without it, `true`: the editor only writes `false`. |
| `steps` | list | The steps, in order. Each has exactly one of the two keys below. |
| `steps[].path` | string | A path file's name without `.path.json` |
| `steps[].command` | string | The name of a command bound with `myelin.on` |

How long a command takes in the preview is not here. The robot does not use it, so it is in the editor's [project file](/files/project-file/).

## When the file is wrong

| Situation | Result |
| --- | --- |
| A path that is not in the folder, an unknown step or another `schema` | Boot fails with `IllegalStateException`, naming the file |
| A command with no binding | The robot code stops as it starts with `IllegalStateException`, naming the command |
| The editor cannot read it | The editor says so when it opens the project, and leaves the file as it is |
