# No test compares screenshots

A test took 70 screenshots of the app and compared each one with a reference picture. It failed when something changed, not when something broke. Of the 102 commits between 1.8.1 and the decision, 36 had to draw reference pictures again, mostly because the design changed on purpose. We found no pull request where the test caught an error. It also failed at random on `main`.

The test is gone. The tests in `tests/ui/` click through the same dialogs and check what they do.

## Considered Options

- **Keep the test, but do not require it**: a check that is often red teaches everybody to ignore red checks.
- **Keep a few screens**: the opening screen and the settings are the ones that change most.

## Consequences

A control that works but looks wrong, for example black text on a black background, does not fail a test. The before and after pictures of each pull request, in light and dark, are the only guard. Do not accept a change to the interface without them.
