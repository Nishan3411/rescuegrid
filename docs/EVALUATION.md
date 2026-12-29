# Evaluation

All numbers were measured on 30 December 2026 on an Apple M5 (macOS arm64, 10 cores, 16 GB) with four
ONNX Runtime threads, on the CPU. Other programs were running on the machine, so treat the timings as
rough.

**Accuracy on real flood footage is unmeasured.** No labelled video of people in a flood, seen from a
drone and licensed for this use, was found. The three tests below bracket the problem but do not
answer it.

## 1. Detector on ordinary photographs (COCO)

400 images from COCO val2017 (300 with people, 100 without; 1215 people). The image IDs are in
`scripts/eval/coco_selection.json`. The models were trained on COCO train2017, so this is their home
ground.

```bash
# annotations: https://s3.amazonaws.com/images.cocodataset.org/annotations/annotations_trainval2017.zip
python scripts/eval/get_coco.py /tmp/coco
python scripts/eval/eval_detector.py coco instances_val2017.json /tmp/coco scripts/eval/coco_selection.json
```

| Model | AP50 | Precision at 0.35 | Recall at 0.35 | ms per image |
|---|---|---|---|---|
| YOLOX-tiny | 0.639 | 0.915 | 0.556 | 16 |
| YOLOX-s (default) | 0.723 | 0.900 | 0.663 | 49 |

## 2. Detector on real drone photographs (VisDrone)

Every fifth or so image of VisDrone2019-DET-val: 100 images, 2462 people, mostly tiny pedestrians in
dry city streets. The data set is for academic use and is not included here. "Tiled" cuts the image
into 640-pixel tiles, which is what the application does.

```bash
python scripts/eval/eval_detector.py visdrone VisDrone2019-DET-val 100
```

| Model | AP50 | Precision at 0.35 | Recall at 0.35 | ms per image |
|---|---|---|---|---|
| YOLOX-tiny, whole image | 0.072 | 0.780 | 0.035 | 20 |
| YOLOX-s, whole image | 0.150 | 0.805 | 0.086 | 86 |
| YOLOX-s, tiled (default) | 0.424 | 0.805 | 0.333 | 401 |

Recall by height of the person in the image, YOLOX-s tiled, score 0.35:

| Height in pixels | under 16 | 16 to 32 | 32 to 64 | 64 and more |
|---|---|---|---|---|
| Recall | 0.007 | 0.232 | 0.615 | 0.850 |
| People | 415 | 1179 | 828 | 40 |

Tiling is worth its cost, but two of three people are still missed. The practical lesson is to fly low enough that a
person is at least 64 pixels tall. For this reason the interface never says an area is clear.

## 3. Whole pipeline on the synthetic flight

`samples/synthetic_flood.mp4` is the only clip with known true positions. It shows ten people in 48
seconds.

```bash
python scripts/eval/eval_pipeline.py
```

| Measure | Result |
|---|---|
| Sampled frames, boxes, candidates | 96, 171, 12 |
| People found | 10 of 10 |
| False or duplicate candidates | 2 |
| Position error, median and largest | 0.73 m, 2.01 m |
| True position inside the 95 % circle | 10 of 10 |
| Processing time | 76 s |

**This is an easy test.** People are pasted-in COCO photographs, large and unobstructed; COCO val was
not used for training but has the same style. The telemetry noise follows the error model that the
position estimate assumes. It proves that the chain works from end to end, not that it is accurate in
the field.

## 4. River forecast

Ridge regression on rain and past discharge against persistence ("tomorrow equals today"). Trained on
1995 to 2014, tuned on 2015 to 2018, tested once on June to October of 2019 to 2024 (918 days). The
application computes these figures at run time; `GET /api/forecast` returns them.

| Days ahead | Persistence MAE | Regression MAE | Reduction (95 % interval) | With a perfect rain forecast |
|---|---|---|---|---|
| 1 | 0.712 | 0.649 | 9 % (7 to 10) | 0.546 |
| 2 | 0.983 | 0.793 | 19 % (16 to 22) | 0.675 |
| 3 | 1.132 | 0.870 | 23 % (18 to 27) | 0.680 |

Units are m³/s. The average hides the important failure: one day ahead, the regression missed 29 of 43 high-flow days and
persistence missed 24. For the flood peak of 27 August 2024 it predicted 10 m³/s where GloFAS has 42. It is therefore
not used to drive the flood map. The target is GloFAS, itself a model, since no open gauge record of the
Vishwamitri was found.

## 5. Flood extent against radar

Sentinel-1 passed over during the real flood on 28 August 2024. Thresholding the change finds 0.09 km²
of new open water. At a 6 m stage, 73 % of that water lies inside the modelled flood, which covers
17 % of the map. The overlap (IoU) is only 0.009, because radar does not see water between buildings:
about 80 % of the modelled area is of that kind. This neither confirms nor refutes the model.

## 6. Routing and allocation

```bash
python scripts/eval/bench.py
```

- 100 random boat routes at a 7 m stage on 11,362 nodes and 14,992 edges: Dijkstra expanded 615,006
  nodes (3.7 ms per route), A* 358,564 (2.6 ms). Costs were equal on all 100.
- 500 random rounds of 14 incidents for 5 teams with scarce seats: the optimiser's value was 5.9 %
  above greedy on average (median 4.7 %, largest 48.6 %, equal in 8 % of rounds), in 10 ms per round. In the demo scenario both methods serve all incidents
  with nearly equal value.
