# Sample media credits

## synthetic_flood.mp4

A computer-generated flight over a flooded street in Vadodara, rendered by
`scripts/data/render_clip.py`. It shows no real event. The label "Synthetic" is on screen and in the
dashboard.

- Building footprints: © OpenStreetMap contributors, ODbL 1.0.
- People: cut out of the nine photographs below, then scaled and recompressed. All nine are under
  [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), which allows redistribution and
  changes with credit. The licence was checked in the COCO val2017 annotations and on each photo's
  Flickr page on 30 December 2026. The original photographs are not in this repository. The authors
  and the people shown have no connection with this project.
- `synthetic_flood.telemetry.json` is the simulated drone pose. `synthetic_flood.truth.json` holds
  the true positions and is used only by tests and the evaluation script, never by the application.

| Photograph | Author | COCO image |
|---|---|---|
| [Waiting for the train](https://www.flickr.com/photos/vasile23/9683835627/) | Vasile Cotovanu | 253835 |
| [Food Trucks at Work](https://www.flickr.com/photos/stupid_systemus/8698627837/) | stupid systemus | 401862 |
| [121023-N-VA590-043](https://www.flickr.com/photos/carat-clwp/8115935734/) | Cooperation Afloat Readiness and Training (CARAT), Commander, Logistics Group Western Pacific | 521259 |
| [postgame walk](https://www.flickr.com/photos/barretthall/2734186920/) | popofatticus | 482800 |
| [Throw Face - Eric](https://www.flickr.com/photos/moresheth/4509187424/) | Moresheth | 283520 |
| [Jimmy & the Banana Boys](https://www.flickr.com/photos/ryanready/5938772497/) | Ryan (ruffin_ready) | 90891 |
| [To surf or not to surf](https://www.flickr.com/photos/magnera/8521689531/) | L.C. Nøttaasen | 187362 |
| [Jelly Doughnut Incident](https://www.flickr.com/photos/bgreenlee/2561836272/) | Brad Greenlee | 329456 |
| [Diamond Middleton](https://www.flickr.com/photos/ethanhickerson/4786676935/) | Ethan Hickerson | 111207 |

## chitravati_rescue.mp4

"IAF rescue stranded people from Chitravati river during Andhra Pradesh floods" (November 2021)

- Source: Government of India, Indian Air Force
  (https://twitter.com/IAF_MCC/status/1461690987235794949)
- Obtained from Wikimedia Commons, through the AeroGuard project's samples folder:
  https://commons.wikimedia.org/wiki/File:IAF_rescue_stranded_people_from_Chitravati_river_during_Andhra_Pradesh_floods.webm
- Licence: Government Open Data License - India (GODL-India),
  https://data.gov.in/government-open-data-license-india
- Changes: seconds 12 to 43 kept, re-encoded to H.264 at 15 frames per second, sound removed by
  `scripts/data/trim_real_clip.py`.

The clip has no drone telemetry, so RescueGrid cannot work out where the people in it are. It was not
filmed in Vadodara. The use of this footage does not suggest endorsement by the Indian Air Force.
