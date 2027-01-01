# Contributing

**You don't need to code to help.** The most useful thing is telling me what's wrong on your block:
[open an issue](https://github.com/openphilly/openphilly/issues/new), or write to hello@openphilly.org.

## Changing the code

1. Get the map running on your computer (see the [README](README.md)).
2. For anything bigger than a small fix, open an issue first, so we can agree on it before you spend time.
3. Make your change, and in `app` run `npm test` and `npm run build`. Both should finish without errors.
4. Open a pull request that says what you changed and how you checked it. A before and after picture helps if it changes
   how the map looks.

## What belongs on the map

- The map shows the city as it stands today.
- A fact about a real place (a height, a date, a name) needs a source someone else can open. Put the link in your pull
  request.
- Detail that is typical rather than recorded, such as windows or parked cars, must never pass for a record. It turns off
  with the "illustrative detail" switch, and the methodology page says how it is drawn.
- Only use pictures, data, and models you have the right to share here. Don't trace or copy from Google Maps, Google
  Earth, or Street View.
