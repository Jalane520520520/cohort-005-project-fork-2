# Coding standards

Judgement calls for review. Mechanical rules (formatting, lint, import
boundaries) live in the checks: run `npm run check`.

## Routes, loaders and actions

### Fail with a thrown response, not a return value

A loader or an action that cannot continue throws. It does not return an
error shape for the component to unpack.

```ts
if (!course) throw data("Course not found", { status: 404 });
```

The route then has one success path. A returned error shape gives every
component a second path to forget about.

### Parse untrusted input with a schema, once, at the edge

Form data, search parameters and request bodies get a zod schema before the
values reach any query. After that the value has a type and you do not check
it again. Coerce numbers through the schema: `Number("")` is `0`, and an empty
`lessonId` once opened lesson 0 for every learner.

### Check permission in the action, not only the loader

A loader guard does not protect an action. They are separate requests. For a
week anybody who was signed in could approve a refund by posting to
`/admin/refunds`.

## Data

### Wrap related writes in a transaction

Two writes that must both land, or neither, go in a transaction. If the second
one fails and the first stayed, you have invented a state nothing knows how to
read. (The refund bug: the refund was approved, the enrollment was never
ended, and the learner kept the course.)

### Avoid the N+1

One query in a loop is N+1 queries. Use a join, or one query with an `IN`.
The notes loader ran one query per lesson, forty lessons per course.

### Paginate anything that can grow

If the row count is a function of how long the product has been alive, add a
limit. The instructor's students page timed out on the first big course.

### Soft-delete anything a person can point at

If another row references it, or a person has a link to it, mark it deleted
and filter it out on read. Deleting a lesson used to take the learners' notes
and bookmarks with it.

### Timestamps are stored as ISO strings in UTC

The refund window closed a day early for learners in Sydney before this.

### Enumerations live in the schema file

A status string the code compares against is an enum in `app/db/schema.ts`,
not a literal repeated across files. Refund status was `"pending"` in four
files and `"Pending"` in one.

### Derive, do not store

If a value can be worked out from another value you already hold, work it
out. Storing it gives you two things that must agree.

```ts
const [items, setItems] = useState(rows);
const count = items.length;
```

## Code shape

### Let the code explain itself

Name and extract until a comment is unnecessary. A comment earns its place
only for a _why_ the code cannot express: a constraint, a decision, a link to
the ADR behind it.

### Name a function for what it returns

`getPendingRefunds`, not `queryRefundsTableFilteredByStatus`.

### Prefer composition to configuration

A function that takes a `mode` flag and branches on it is two functions that
have not been separated yet. The same goes for a component with a `variant`
prop that changes what it renders rather than how it looks.

### Prefer a pure function

If it can be written without reading the clock, the database or the network,
write it that way.

### Never mutate a value you were handed

Take a copy, change the copy, hand the copy back.

### Do not use a default parameter to hide a required one

If the caller must always pass it, make them.

### Assert an invariant rather than commenting it

### Keep an export private until a second caller appears

## React

### Do not put a side effect in the render path

Anything that touches the outside world belongs in an effect or an action.

### Split a component when it grows a second reason to change

A component that both fetches and lays out is two components.

### Debounce anything that fires on keystroke

### Colour is never the only signal

## Tests

### Arrange tests through the module under test

Test setup calls the module's own functions. When the function you need does
not exist, add it to the module rather than inserting rows directly, so a
change to how the module stores its data leaves its tests alone.

### Write the test before the fix

A bug fix arrives with a test that fails without it.

### Name a test for the behaviour

`"refuses a refund after the window closes"`, not `"refund test 3"`.

### Keep the fixture close to the test

A shared fixture that every test bends is worse than a little duplication.

### Do not mock what you own

## Pull requests

### A pull request does one thing

If the title needs an "and", it is two pull requests.
