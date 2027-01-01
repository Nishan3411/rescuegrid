# Design

Two interfaces share one identity: the public site in `site/` and the application in `frontend/`. This page records what they are for and the decisions behind them.

## Who it is for

- **Operator.** Watches footage, decides what is a person, plans. Works under time pressure and must see at once what waits for them.
- **Commander.** Approves or refuses plans. Needs the reasons, the route and the water depth on one screen.
- **Observer.** Follows an exercise and cannot change it.
- **Visitor of the site.** Should understand in a minute what the machine does, what people decide, and that all of it is a simulation.

## The idea

*Search lanes that end at a person.* That is the logo: three lanes flown back and forth, and a dot where somebody was found. The map is a sheet with a grid, and everything has a place on it, such as `F2-66`.

Colours have one meaning each, in both interfaces:

- **Orange:** a person has to decide.
- **Blue:** water, and plain information.
- **Green:** approved or safe.
- **Red:** people in danger, a closed road, or something broken.

A dashed line is a plan nobody has approved. A solid line is approved. No meaning depends on colour alone.

## Tokens

Defined in `frontend/styles/tokens.css`. The site imports that file.

| Role | Night | Day |
|---|---|---|
| Page, panel, raised | `#080E13` `#101A22` `#172530` | `#DDE5E1` `#F8F9F6` `#EBEFEB` |
| Text, second text | `#F0F5FA` `#A2B5C2` | `#13212A` `#4A5C66` |
| Decide | `#FF6A2B` | `#B93E0A` |
| Water and information | `#38BBEA` | `#0B678E` |
| Safe | `#3ED49A` | `#0A7049` |
| Danger, as text and as a fill | `#FF6A70` `#FA4C53` | `#BD1C2C` |

- **Type:** Space Grotesk for headings, Inter for the interface, IBM Plex Mono for figures, times and grid squares.
- **Shape:** rules and rows instead of cards, corners of 3 px, larger targets on touch screens.
- **Motion:** 140 ms for controls, 240 ms for the interface, 340 ms for panels. Reduced motion stops rain, water and camera flights.

## Site

| Page | Content |
|---|---|
| `/` | The flight, twelve pictures to judge, a river to raise, six ways around the second person, the application, what the model misses |
| `/measurements` | What was measured, how, and what the numbers do not say |
| `/docs` | Installation, a first exercise, settings, limits |

![The site](images/site.webp)

**The flight is one camera move through one model.** It starts beside the drone over a flooded street, rises to the satellite picture of the dry city, falls through the clouds while the river rises, follows a drone along its lanes, stops where the model draws boxes, goes down to one person, and leaves with the boat. The gauge at the edge and the line of figures show the state of the scene: scenario time, river height, eye height and grid square.

**The data is recorded, not drawn.** `site/scripts/record.py` runs the real program: it scans the synthetic clip, confirms the people found, plans, simulates the search, and asks the server for everything it should refuse. Flight track, scores, circles, route and answers on the site come from that run. The city, its terrain and its flood grid are the ones of the application. Heights are drawn 1.5 times larger, and the site says so.

**The visitor does the operator's work.** Twelve pictures show ten people. Two of them turn up twice, and the program did not notice. The end of the exercise says so.

**The site says what fails.** The one bright section is about the model missing two of three people in real drone photographs.

![Four parts of the site: the street with the people found, the city under eight metres of water, the approved boat on its way, and the crowd with those the model found in blue](images/exercises.webp)

**Every exercise has its own model, cut out of the same city.** The earth is visible at the cut edges, like a block on a table.

- **The street** where the twelve pictures were taken, at night. The searchlight of the drone rests on the roof or the water of the picture being judged. Each answer leaves a ring in its colour, and the end shows the people where they really were.
- **The river** is the whole city. The slider fills it with water and closes the roads. Heights are drawn eight times larger here.
- **The barrier.** The route of one plan is a strip of the city. Every attempt to avoid the second person pushes the boat against a closed barrier. Only the second person opens it; then the route turns solid and green, and the boat sails.
- **The crowd.** Four ranks of fifty people in daylight, as tall as they are in a drone picture. A line of light goes over them, and those the model finds turn blue. How many is measured, which ones is drawn by lot, and the page says so.
- **The table.** The picture of the application lies flat like a map and stands up while the page is scrolled.

Boat, barrier and people are drawn larger than life so that they can be seen. The page says so beside the barrier.

The scenes are drawn by code with the modules in `frontend/twin/`; there are no model files. Each loads when it comes near the window, pauses when hidden, and lowers its resolution if frames take too long. Without WebGL or without a graphics card the flight is a still image, the exercises use flat maps, and the crowd is left out because the bars beside it say the same. With reduced motion every scene stands still and shows its end state.

## Application

| Group | Pages |
|---|---|
| Situation | Mission control, Digital twin, Disaster overview, Weather |
| Find | Drone fleet, Camera feeds, Detection review, Satellite |
| Rescue | Survivor registry, Rescue priority, Route planning, Resource allocation, Mission approvals, Communications |
| Record | Mission timeline, Playback, Reports, Settings |

`Cmd K` searches pages, places, teams and people. `?` lists the shortcuts. What is selected is part of the address.

**The map never goes away.** On most pages it fills the screen and the work opens in a panel beside it. Working pages keep it at their side. It is one scene for all pages, so changing the page does not load the city again.

![Mission control](images/home.webp)

**The first page answers one question:** what waits for a person? Candidates, plans and messages are in one list, each with who may decide.

**A decision shows its reasons.** A candidate comes with its picture, its error circle, the depth there, and people already counted nearby. A plan comes with its route on the map, the depth along the way and the fingerprint of exactly this version.

![A plan before approval](images/approve.webp)

**Time is a control.** The strip below the map shows the river over six days. Dragging it looks ahead without moving the exercise. Playback repeats what happened from the log.

**Light shows where a person is needed.** An orange column stands over every open candidate and every plan that waits for a second person. It turns green for a moment after approval, then goes.

**Movement explains a change.** The city grows once per load. A new route draws itself from its start, boats leave a wake, and a line runs through the area a drone is searching. A decided candidate's sheet turns over. With reduced motion everything is in place at once.

**The sign-in page is an illustration.** It is built from the app's own models, is marked Simulation, and shows no real place or event.

**The word Simulation stays on the screen,** on the map, in the reports and in every message. Messages can be drafted and approved, and are never sent.

## Day and narrow screens

The day theme is a paper map for a screen in sunlight. On a phone the map takes the top, the work scrolls below it, and the map can fill the screen.

| Day | Phone |
|---|---|
| ![Disaster overview by day](images/day.webp) | <img src="images/phone.webp" alt="Detection review on a phone" width="230"> |

## Checks

`npm run check` in `frontend/` starts a disposable server with a running exercise, opens 25 views at 11 sizes in both themes, applies the WCAG 2.2 AA rules of axe, and carries out 20 tasks. `npm run check` in `site/` does the same for its three pages. Neither replaces a test with a screen reader, which has not been done. Only Chromium was used.
