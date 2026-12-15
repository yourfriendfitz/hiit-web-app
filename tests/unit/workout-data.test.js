import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  validateExerciseMetadata,
  validateWorkoutProgram,
} from "../../src/data";

const readJson = (fileName) =>
  JSON.parse(
    readFileSync(new URL(`../../public/${fileName}`, import.meta.url)),
  );

const fileHash = (fileName) =>
  createHash("sha256")
    .update(
      readFileSync(
        new URL(`../../public/${fileName}`, import.meta.url),
        "utf8",
      ).replace(/\r\n/g, "\n"),
    )
    .digest("hex");

describe("workout data contract", () => {
  it("keeps the exercise metadata source unchanged", () => {
    expect(fileHash("exercises.json")).toBe(
      "e6e67616f44d622c37a90cb35d1fe33c98993fce18d64725e328740054f298b5",
    );
  });

  it("has weeks, days, and workout exercise slots", () => {
    const data = validateWorkoutProgram(readJson("data.json"));

    expect(data).toHaveLength(120);
    expect(data.every((week) => week.length === 5)).toBe(true);

    for (const week of data) {
      for (const workout of week) {
        expect(workout).toEqual(
          expect.objectContaining({
            exercises: expect.any(Array),
            name: expect.any(String),
          }),
        );
        expect(workout.exercises.length).toBeGreaterThan(0);
      }
    }
  });

  it("preserves the original first 73 weeks and repeats future cycles 8-10", () => {
    const data = validateWorkoutProgram(readJson("data.json"));
    const cycleLength = 12;
    expect(data).toHaveLength(cycleLength * 10);

    expect(
      createHash("sha256")
        .update(JSON.stringify(data.slice(0, 73)))
        .digest("hex"),
    ).toBe("06601d0ef682201523e134837c0065fff16055e8d8fad6f5b923b48b7647e3f1");

    const firstFutureFullCycle = data.slice(84, 96);
    for (const startWeek of [96, 108]) {
      expect(data.slice(startWeek, startWeek + cycleLength)).toEqual(
        firstFutureFullCycle,
      );
    }
  });

  it("applies exercise swaps only from the week-74 cutover", () => {
    const data = validateWorkoutProgram(readJson("data.json"));
    const allIds = (weeks) =>
      weeks.flatMap((week) =>
        week.flatMap((workout) => workout.exercises.map(({ id }) => id)),
      );
    const exerciseAt = (weekIndex, dayIndex, exerciseIndex) =>
      data[weekIndex][dayIndex].exercises[exerciseIndex];

    expect(allIds(data.slice(0, 73))).toEqual(
      expect.arrayContaining([
        "legpress",
        "machinechestpress",
        "smithmachinerow",
      ]),
    );
    expect(exerciseAt(72, 4, 0)).toMatchObject({ id: "legpress" });

    // The first updated slots start on Monday, Dec 21, 2026 (program week 74).
    expect(exerciseAt(73, 4, 0)).toMatchObject({
      id: "backsquat",
      repsOrDuration: 8,
      rpeOrPercent: "~7-8",
      earlyRpe: "~6-7",
      lastRpe: "~7-8",
      warmupSets: 2,
      rest: "3-5 min",
      lastSetTech: "N/A",
    });
    expect(exerciseAt(77, 0, 4)).toMatchObject({
      id: "deadlift",
      repsOrDuration: 5,
      rpeOrPercent: "~7-8",
      earlyRpe: "~6-7",
      lastRpe: "~7-8",
      warmupSets: 2,
      rest: "3-5 min",
      lastSetTech: "N/A",
    });
    expect(exerciseAt(77, 3, 0)).toMatchObject({
      id: "barbellbenchpress",
      repsOrDuration: 10,
      rpeOrPercent: "~7-8",
      earlyRpe: "~6-7",
      lastRpe: "~7-8",
      warmupSets: 2,
      rest: "3-5 min",
      lastSetTech: "N/A",
    });

    for (const week of data.slice(73)) {
      const ids = allIds([week]);
      expect(ids).not.toContain("legpress");
      expect(ids).not.toContain("machinechestpress");
      expect(ids).not.toContain("smithmachinerow");
    }
    expect(
      data[77][1].exercises.some(({ id }) => id === "legpresscalfpress"),
    ).toBe(true);
  });

  it("preserves effort, warm-up, and rest for strength slots", () => {
    const data = validateWorkoutProgram(readJson("data.json"));
    // Check introductory and later cycle slots at their early and late points.
    for (const weekIndex of [0, 4, 5, 11, 12, 16, 17, 23, 119]) {
      const week = data[weekIndex];
      const squat = week[4].exercises.find(({ id }) => id === "backsquat");
      const deadlift = week[0].exercises.find(({ id }) => id === "deadlift");
      const bench = week[3].exercises.find(
        ({ id }) => id === "barbellbenchpress",
      );

      for (const exercise of [squat, deadlift, bench].filter(Boolean)) {
        expect(exercise).toMatchObject({
          warmupSets: 2,
          rest: "3-5 min",
          rpeOrPercent: expect.any(String),
        });
      }
      if (squat) {
        expect(squat).toMatchObject({ earlyRpe: "~6-7", lastRpe: "~7-8" });
      }
      if (deadlift) {
        expect(deadlift).toMatchObject({
          earlyRpe: "~6-7",
          lastRpe: "~7-8",
        });
      }
      if (bench && bench.repsOrDuration === 10) {
        expect(bench).toMatchObject(
          weekIndex % 12 === 5
            ? { earlyRpe: "~6-7", lastRpe: "~7-8" }
            : { earlyRpe: "~7-8", lastRpe: "~8-9" },
        );
      }
    }

    for (const weekIndex of [77, 89, 101, 113]) {
      const cycleWeekSixBench = data[weekIndex][3].exercises.find(
        ({ id }) => id === "barbellbenchpress",
      );
      expect(cycleWeekSixBench).toMatchObject({
        warmupSets: 2,
        rest: "3-5 min",
        rpeOrPercent: "~7-8",
        earlyRpe: "~6-7",
        lastRpe: "~7-8",
      });
    }
  });

  it("keeps free-text-compatible exercise programming fields", () => {
    const data = validateWorkoutProgram(readJson("data.json"));

    for (const week of data) {
      for (const workout of week) {
        for (const exercise of workout.exercises) {
          expect(exercise).toEqual(
            expect.objectContaining({
              id: expect.any(String),
              notes: expect.any(String),
              repsOrDuration: expect.anything(),
              rest: expect.any(String),
              rpeOrPercent: expect.anything(),
              warmupSets: expect.any(Number),
              workingSets: expect.any(Number),
            }),
          );
        }
      }
    }
  });

  it("keeps exercise metadata typed and loadable", () => {
    const exercises = validateExerciseMetadata(readJson("exercises.json"));

    expect(exercises).toHaveLength(111);
    expect(exercises[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        name: expect.any(String),
      }),
    );
  });

  it("rejects malformed workout data at the typed boundary", () => {
    expect(() =>
      validateWorkoutProgram([[{ name: "Bad Workout", exercises: [{}] }]]),
    ).toThrow(/missing id/);
  });
});
