# Open Philly

A 3D map of Philadelphia as it stands today, in your browser: **https://openphilly.org/**

Fly around, search for an address, or click a building to see how tall it is and when it was built, or the City's best
estimate. It is drawn from public records, mostly the City's building outlines, property records, and laser survey,
along with OpenStreetMap. It's best viewed on a computer.

## See something wrong?

**Know your block? Help make it right.** Click a building and tell me what's wrong: when it was really built, what it's
made of, or that it's gone. A link or a photo you took helps. You can also run
the map yourself and change it: see below.

Press **Feedback** by the name at the top left of the map. It opens an email or an issue here, with a link to what
you're looking at. Or [open an issue](https://github.com/openphilly/openphilly/issues/new) yourself, or write to
hello@openphilly.org, and say where it is. The map's Feedback box can't attach a photo, so add it to the email or the issue.

Helpful things to report:

- a building that's missing or the wrong height
- a wrong name
- somewhere the map is slow or breaks, with your computer and browser
- an idea

Issues are public, so please leave out personal information.

## What is real and what is typical

Building outlines, heights, streets, and trees come from surveys and records. Some detail, such as windows, parked cars,
trains, and ships, is typical rather than recorded. The
[methodology page](https://openphilly.org/methodology.html) says which is which and lists the sources of what you see.

## Run it on your own computer

You need [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 20 or later. Then:

```
git clone https://github.com/openphilly/openphilly.git
cd openphilly/app
npm install
npm run map-files
npm run dev
```

`npm run map-files` downloads the finished map, about 100 MB. `npm run dev` prints an address to open in your browser.
Change a file in `app/src` and the page updates by itself. If Windows PowerShell refuses to run `npm`, type `npm.cmd` instead.

`npm install` may warn about vulnerabilities. When we checked on 1 January 2027, they were all in the developer tools, not in the
code the page uses. The flyover video isn't included, so that page has no video in your copy.

- `app/src` is the page: `main.ts` starts it, `scene/` draws the city, and `hud/` is the text, buttons, and cards on top.
- `app/public` is the other pages and pictures.
- `npm test` runs the checks, and `npm run build` makes a copy to put on a web server, in `app/dist`.

### Build the map yourself

You don't need this to run or change the page. The code that makes the map's files from the City's records and the other sources
is in `pipeline/`, in Python. It downloads about 3 GB of public data, then takes a few hours: see
[docs/build.md](docs/build.md).

Comments in the code sometimes name a design note or a report (`DESIGN.md`, `docs/...`, `reports/...`) that isn't here.

## Contributing

Pull requests are welcome. Unless you say otherwise when you send it, code you contribute is under the Apache License 2.0, like the
rest, map data is under the Open Database License, and words and pictures are under Creative Commons Attribution 4.0. You keep the
copyright in all of it. Please send only work you have the right to share, including anything an AI tool helped you make.

For a date, a height, or another fact about a building, link the source. Please don't copy or trace from Google Maps, Street View, or
a scanned map whose owner hasn't allowed it.

See [CONTRIBUTING.md](CONTRIBUTING.md) before you send a change.

## How it was made

I built this with Claude, an AI coding tool, which wrote the code. The building outlines, heights, and dates come from
public records, not from the AI.

Made by Russell Richie. Map data includes © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.

## License

The code is under the [Apache License 2.0](LICENSE). You can use it, change it, and share it, commercially too, if you keep the
license and the notices and say which files you changed. The license doesn't cover the Open Philly name: please call your version
something else, though you're welcome to say it's based on Open Philly.

The map data has its own terms. This project's own part of it is under the [Open Database License](LICENSE-DATA), the same one
OpenStreetMap uses: use it for anything, give credit, and share a changed version of the data the same way. The rest comes from the
City, OpenStreetMap, and others, and keeps their terms: see the [data notice](DATA_NOTICE.md).

The place stories, the text of the site's pages, and our pictures and videos are under
[Creative Commons Attribution 4.0](LICENSE-MEDIA): reuse them, commercially too, if you credit Open Philly, link the license, and say
what you changed. For a picture or video of the map, also credit "© OpenStreetMap contributors". Anything in them that belongs to someone
else, such as music, isn't included.
