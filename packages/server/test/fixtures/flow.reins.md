---
reins: 1
name: flow
task: show every shape the canvas draws
budget: { turns: 40, minutes: 30 }
always: []
---

## phase plan
> Plan the work.

## fork
next: a
next: b

## phase merge
> Put the two results together.

## repeat
until: tests pass
max: 3

### repeat
until: tests pass
max: 2

#### run `npm test`

#### phase patch
> Patch what the tests found.

## if tests pass

### phase ship
> Ship it.

### else

### say
> Explain what is left.

## phase wrap
next: shared
> Wrap up.

## end

## phase branch a
id: a
> Work on a.

## end

## phase branch b
id: b
> Work on b.

## end

## phase shared
> A block reached only by a link.

## end
