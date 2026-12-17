import { expect, test } from "@playwright/test";

const TEST_NOW = "2025-08-04T12:00:00-05:00";

async function freezeDate(page, nowIso = TEST_NOW) {
  await page.addInitScript((fixedNowIso) => {
    const fixedTimestamp = new Date(fixedNowIso).getTime();
    const RealDate = Date;

    function MockDate(...args) {
      if (this instanceof MockDate) {
        return args.length > 0
          ? new RealDate(...args)
          : new RealDate(fixedTimestamp);
      }

      return new RealDate(fixedTimestamp).toString();
    }

    MockDate.now = () => fixedTimestamp;
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;
    window.Date = MockDate;
  }, nowIso);
}

async function seedWeightRecords(page, records) {
  await page.goto("/");
  await page.evaluate(async (seedRecords) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("hiit-app-db", 1);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("Weights")) {
          const store = db.createObjectStore("Weights", {
            autoIncrement: true,
          });
          store.createIndex("id", "id", { unique: false });
          store.createIndex("date", "date", { unique: false });
          store.createIndex("weight", "weight", { unique: false });
        }
      };

      request.onerror = () => reject(request.error);

      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("Weights", "readwrite");
        const store = tx.objectStore("Weights");

        seedRecords.forEach((record) => store.put(record));

        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, records);
}

async function getLastWeightRecord(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("hiit-app-db", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("Weights", "readonly");
    const request = tx.objectStore("Weights").getAll();
    const records = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return records.at(-1);
  });
}

async function clearWeightRecords(page) {
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("hiit-app-db", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("Weights", "readwrite");
    const request = tx.objectStore("Weights").clear();
    await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    db.close();
  });
}

function createBackupFile(records) {
  return {
    name: "hiit-history-backup-2026-06-26.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        app: "hiit-web-app",
        format: "weights-backup",
        formatVersion: 1,
        exportedAt: "2026-06-26T20:32:30.000Z",
        recordCount: records.length,
        records,
      }),
    ),
  };
}

async function recordDirectoryScrollRequests(page) {
  await page.addInitScript(() => {
    window.directoryScrollRequests = [];
    Element.prototype.scrollIntoView = function (options) {
      window.directoryScrollRequests.push({
        behavior: options?.behavior,
        block: options?.block,
        weekIndex: this.getAttribute("data-week-index"),
      });
    };
  });
}

test.beforeEach(async ({ page }) => {
  await freezeDate(page);
});

test("loads the current workout on app launch", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Upper (Strength Focus)", level: 1 }),
  ).toBeVisible();
  await expect(
    page.locator('[data-workout-instance="today"] .workout-section__meta'),
  ).toHaveText("Cycle Week 2/12 • Day 1");
  await expect(page.getByText("Training log", { exact: true })).toBeVisible();
  await expect(page.locator(".exercise-card button").first()).toBeVisible();
  await expect(page.locator("#versionIndicator")).toHaveText("v4.3.0");
});

test("opens the final cycle and its updated strength workout", async ({
  page,
}) => {
  await page.goto("/#/directory");

  const finalCycle = page.locator('[data-cycle-index="9"]');
  await expect(finalCycle).toContainText("Cycle 10 of 10");
  await expect(finalCycle).toContainText("Aug 23, 2027 - Nov 14, 2027");
  await finalCycle.locator("summary").first().click();
  await finalCycle.locator('[data-week-index="119"] summary').click();
  await finalCycle.locator('a[href="#/workout?week=119&day=0"]').click();

  await expect(
    page.locator('.exercise-card[data-exercise-id="deadlift"]'),
  ).toBeVisible();
  await expect(page.locator(".route-header__subtitle")).toHaveText(
    "Cycle Week 12/12 • Day 1",
  );
});

test("adds and removes one recent missed workout from home", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByTestId("workout-section")).toHaveCount(1);
  await page.getByRole("button", { name: "Add missed workout" }).click();

  const quickAddOptions = page.locator(".quick-add__option");
  await expect(quickAddOptions).toHaveCount(2);
  await expect(quickAddOptions.first()).toContainText("Fri, Aug 1");
  await expect(quickAddOptions.nth(1)).toContainText("Thu, Jul 31");
  await quickAddOptions.first().click();

  const workoutSections = page.getByTestId("workout-section");
  await expect(workoutSections).toHaveCount(2);
  await expect(workoutSections.first()).toContainText("Today");
  await expect(workoutSections.nth(1)).toContainText("Added missed workout");
  await expect(workoutSections.nth(1)).toContainText(
    "Fri, Aug 1 • Cycle Week 1/12 • Day 5",
  );
  await expect(
    page.getByRole("button", { name: "Add missed workout" }),
  ).toHaveCount(0);

  expect(
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map(
        (element) => element.id,
      );
      return new Set(ids).size === ids.length;
    }),
  ).toBe(true);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await workoutSections
    .nth(1)
    .getByRole("button", { name: /^Remove / })
    .click();
  await expect(workoutSections).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Add missed workout" }),
  ).toBeVisible();
});

test("stores a missed-workout weight with its authored exercise id", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add missed workout" }).click();
  await page.locator(".quick-add__option").first().click();

  const addedWorkout = page.locator('[data-workout-instance^="missed-"]');
  const firstExercise = addedWorkout.locator(".exercise-card").first();
  const exerciseId = await firstExercise.getAttribute("data-exercise-id");
  await firstExercise.locator("button").first().click();
  await firstExercise.locator('input[id^="weight-"]').fill("Added 155");
  await firstExercise.getByRole("button", { name: "Save" }).click();

  await expect(
    firstExercise.locator(".exercise-card__status .weight-badge"),
  ).toContainText("Added 155");
  await expect
    .poll(() => getLastWeightRecord(page).then((record) => record?.id))
    .toBe(exerciseId);

  await page.goto("/#/history");
  await expect(page.getByText(/Added 155/)).toBeVisible();
});

test("renders one-handed navigation and scannable workout summaries", async ({
  page,
}) => {
  await page.goto("/#/workout?week=0&day=0");
  await expect(
    page.getByRole("button", { name: "Add missed workout" }),
  ).toHaveCount(0);

  const navigation = page.getByTestId("bottom-navigation");
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Home" })).toBeVisible();
  await expect(
    navigation.getByRole("link", { name: "Directory" }),
  ).toBeVisible();
  await expect(navigation.getByRole("link", { name: "History" })).toBeVisible();

  for (const link of await navigation.getByRole("link").all()) {
    const box = await link.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }

  const firstExercise = page.locator(".exercise-card").first();
  await expect(firstExercise.locator(".exercise-card__name")).toBeVisible();
  await expect(
    firstExercise.locator(".exercise-card__programming"),
  ).toContainText("working sets");

  await firstExercise.locator("button").first().click();
  const weightInput = firstExercise.locator('input[id^="weight-"]');
  const saveButton = firstExercise.getByRole("button", { name: "Save" });
  await expect(weightInput).toHaveAttribute("inputmode", "text");
  await expect(saveButton).toBeVisible();
  expect((await saveButton.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("collapses expanded exercise details as one grid transition", async ({
  page,
}) => {
  await page.goto("/#/workout?week=0&day=0");

  const firstExercise = page.locator(".exercise-card").first();
  const accordion = firstExercise.locator(".accordion-content");
  await firstExercise.locator("button").first().click();
  await expect(accordion).toHaveClass(/open/);

  await firstExercise.locator("button").first().click();

  expect(
    await accordion.evaluate((element) => {
      const styles = window.getComputedStyle(element);
      return {
        maxHeight: styles.maxHeight,
        transitionProperty: styles.transitionProperty,
      };
    }),
  ).toEqual({
    maxHeight: "none",
    transitionProperty: "grid-template-rows",
  });

  await expect(accordion).toHaveCSS("grid-template-rows", "0px");
});

test("preserves separate drafts and set checks for repeated exercise instances", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add missed workout" }).click();
  await page.locator(".quick-add__option").nth(1).click();

  const today = page.locator('[data-workout-instance="today"]');
  const missed = page.locator('[data-workout-instance^="missed-"]').first();
  const sharedExerciseId = await page.evaluate(() => {
    const todayIds = [
      ...document.querySelectorAll(
        '[data-workout-instance="today"] .exercise-card',
      ),
    ].map((card) => card.getAttribute("data-exercise-id"));
    const missedIds = [
      ...document.querySelectorAll(
        '[data-workout-instance^="missed-"] .exercise-card',
      ),
    ].map((card) => card.getAttribute("data-exercise-id"));
    return todayIds.find((id) => missedIds.includes(id));
  });
  expect(sharedExerciseId).toBeTruthy();
  const todayCard = today
    .locator(`.exercise-card[data-exercise-id="${sharedExerciseId}"]`)
    .first();
  const missedCard = missed
    .locator(`.exercise-card[data-exercise-id="${sharedExerciseId}"]`)
    .first();

  for (const [card, draft] of [
    [todayCard, "Today 205; RPE 8*"],
    [missedCard, "Missed 185; tempo"],
  ]) {
    const toggle = card.locator(".exercise-card__toggle");
    await toggle.click();
    const input = card.getByLabel("Weight or notes");
    await input.fill(draft);
    const firstSet = card.getByRole("checkbox").first();
    await firstSet.check();
    await toggle.click();
    await expect(card.locator('input[id^="weight-"]')).toHaveAttribute(
      "value",
      draft,
    );
    await expect(card.locator('input[type="checkbox"]').first()).toBeChecked();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  }

  await todayCard.locator(".exercise-card__toggle").click();
  await expect(todayCard.getByLabel("Weight or notes")).toHaveValue(
    "Today 205; RPE 8*",
  );
  await todayCard.getByRole("button", { name: "Save" }).click();
  await expect(
    todayCard.locator(".exercise-card__status .weight-badge"),
  ).toContainText("Today 205; RPE 8*");
  await expect(
    missedCard.locator(".exercise-card__status .weight-badge"),
  ).toContainText("Today 205; RPE 8*");
  await expect(missedCard.locator('input[id^="weight-"]')).toHaveValue(
    "Missed 185; tempo",
  );
  await expect(
    missedCard.locator('input[type="checkbox"]').first(),
  ).toBeChecked();
});

test("fits the fixed Pull sample and logger action above navigation", async ({
  page,
}) => {
  await freezeDate(page, "2026-12-16T12:00:00-06:00");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const cards = page.locator('[data-workout-instance="today"] .exercise-card');
  await expect(cards).toHaveCount(7);
  const navigation = page.getByTestId("bottom-navigation");
  const firstCard = cards.first();
  const rowSeven = cards.nth(6);
  const initial = await page.evaluate(() => ({
    scrollY: window.scrollY,
    navTop: document
      .querySelector('[data-testid="bottom-navigation"]')
      .getBoundingClientRect().top,
    rowSevenBottom: document
      .querySelectorAll('[data-workout-instance="today"] .exercise-card')[6]
      .getBoundingClientRect().bottom,
  }));
  expect(initial.scrollY).toBe(0);
  expect(initial.rowSevenBottom).toBeLessThan(initial.navTop);
  await expect(rowSeven.locator(".exercise-card__name")).toBeVisible();

  const toggle = firstCard.locator(".exercise-card__toggle");
  await toggle.click();
  const input = firstCard.getByLabel("Weight or notes");
  const save = firstCard.getByRole("button", { name: "Save" });
  const boxes = await page.evaluate(() => {
    const navTop = document
      .querySelector('[data-testid="bottom-navigation"]')
      .getBoundingClientRect().top;
    const inputBox = document
      .querySelector('input[id^="weight-"]')
      .getBoundingClientRect();
    const saveBox = document
      .querySelector(".weight-logger__controls button")
      .getBoundingClientRect();
    return {
      navTop,
      inputBottom: inputBox.bottom,
      saveBottom: saveBox.bottom,
      scrollY: window.scrollY,
    };
  });
  await expect(input).toBeVisible();
  await expect(save).toBeVisible();
  await expect(toggle).toBeFocused();
  expect(boxes.scrollY).toBe(0);
  expect(boxes.inputBottom).toBeLessThan(boxes.navTop);
  expect(boxes.saveBottom).toBeLessThan(boxes.navTop);
  const readingOrder = await firstCard.evaluate((card) => {
    const logger = card.querySelector(".weight-logger");
    const metrics = card.querySelector(".metric-grid");
    return Boolean(
      logger &&
      metrics &&
      logger.compareDocumentPosition(metrics) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(readingOrder).toBe(true);
  await expect(navigation).toBeVisible();
});

test("keeps collapsed controls out of tab order and focus on the toggle after opening", async ({
  page,
}) => {
  await page.goto("/#/workout?week=0&day=0");
  const card = page.locator(".exercise-card").first();
  const toggle = card.locator(".exercise-card__toggle");
  const panel = card.locator(".accordion-content");

  await expect(
    page.getByRole("textbox", { name: "Weight or notes" }),
  ).toHaveCount(0);
  await expect(panel).toHaveAttribute("aria-hidden", "true");
  await expect(panel).toHaveAttribute("inert", "");
  await toggle.focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).not.toHaveAttribute("id", /^weight-/);

  await toggle.click();
  await expect(toggle).toBeFocused();
  await expect(
    page.getByRole("textbox", { name: "Weight or notes" }),
  ).toBeVisible();
  await expect(card.getByLabel("Weight or notes")).toBeVisible();
  await expect(card.getByRole("button", { name: "Save" })).toBeVisible();
});

test("uses bottom navigation for directory, history, and home", async ({
  browserName,
  page,
}) => {
  await page.goto("/#/workout?week=0&day=0");

  const navigation = page.getByTestId("bottom-navigation");
  await page.evaluate(() => {
    const scrollTo = window.scrollTo.bind(window);
    window.routeResetCalls = 0;
    window.scrollTo = (...args) => {
      const [position] = args;
      if (position?.top === 0 && position?.left === 0) {
        window.routeResetCalls += 1;
      }
      scrollTo(...args);
    };
  });

  if (browserName === "chromium") {
    await page.evaluate(() => {
      document.querySelector("#appContent").style.paddingBottom = "1000px";
      document.scrollingElement.scrollTop =
        document.scrollingElement.scrollHeight;
    });
    expect(
      await page.evaluate(() => document.scrollingElement.scrollTop),
    ).toBeGreaterThan(0);
  }

  await navigation.getByRole("link", { name: "Directory" }).click();
  await expect
    .poll(() => page.evaluate(() => window.routeResetCalls))
    .toBeGreaterThan(0);

  await expect(
    page.getByRole("heading", { name: "Program Week 1", exact: true }),
  ).toBeVisible();

  await navigation.getByRole("link", { name: "History" }).click();
  await expect(page.getByPlaceholder("Search exercises...")).toBeVisible();

  await navigation.getByRole("link", { name: "Home" }).click();
  await expect(
    page.getByRole("heading", { name: "Upper (Strength Focus)", level: 1 }),
  ).toBeVisible();
});

test("opens the directory and loads a selected workout route", async ({
  page,
}) => {
  await page.goto("/#/directory");

  await expect(
    page.getByRole("heading", { name: "Program Week 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Cycle 1 of 10", exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-cycle-index="0"]')).toHaveJSProperty(
    "open",
    true,
  );
  await expect(page.locator('[data-cycle-index="1"]')).toHaveJSProperty(
    "open",
    false,
  );
  await page.locator('[data-cycle-index="1"] > summary').click();
  await expect(page.locator('[data-cycle-index="1"]')).toHaveJSProperty(
    "open",
    true,
  );
  await expect(
    page.getByRole("heading", { name: "Program Week 13", exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-week-index="0"]')).toHaveJSProperty(
    "open",
    false,
  );
  await expect(page.locator('[data-week-index="1"]')).toHaveJSProperty(
    "open",
    true,
  );
  await expect(page.locator('a[href="#/workout?week=0&day=0"]')).toBeHidden();
  await page.locator('[data-week-index="0"] > summary').click();
  await expect(page.locator('a[href="#/workout?week=0&day=0"]')).toBeVisible();

  await page.goto("/#/workout?week=0&day=0");

  await expect(page.locator(".route-header__subtitle")).toHaveText(
    "Cycle Week 1/12 • Day 1",
  );
  await expect(
    page.locator("#appContent .exercise-card button").first(),
  ).toBeVisible();
});

test("positions the directory at the current week once and keeps workout links usable", async ({
  page,
}) => {
  await recordDirectoryScrollRequests(page);
  await page.goto("/#/directory");

  await expect
    .poll(() => page.evaluate(() => window.directoryScrollRequests))
    .toEqual([{ behavior: "smooth", block: "start", weekIndex: "1" }]);
  await expect(page.locator('[data-current-week="true"]')).toContainText(
    "Current",
  );
  await expect(page.locator('[data-current-week="true"]')).toContainText(
    "Cycle Week 2/12",
  );
  await expect(page.locator('[data-current-week="true"]')).toHaveJSProperty(
    "open",
    true,
  );

  await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
  await page.waitForTimeout(50);
  expect(
    await page.evaluate(() => window.directoryScrollRequests),
  ).toHaveLength(1);

  await page.locator('[data-week-index="0"] > summary').click();
  await page.locator('a[href="#/workout?week=0&day=0"]').click();
  await expect(page.locator(".exercise-card").first()).toBeVisible();
});

test("uses immediate directory positioning when reduced motion is requested", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await recordDirectoryScrollRequests(page);
  await page.goto("/#/directory");

  await expect
    .poll(() => page.evaluate(() => window.directoryScrollRequests))
    .toEqual([{ behavior: "auto", block: "start", weekIndex: "1" }]);
});

test("saves a free-text weight and shows it in history", async ({ page }) => {
  await page.goto("/#/workout?week=0&day=0");

  const freeTextWeight = "40s; 9 for 95 9 RPE*";
  const firstExercise = page.locator(".exercise-card").first();
  await firstExercise.locator("button").first().click();
  await firstExercise.locator('input[id^="weight-"]').fill(freeTextWeight);
  await firstExercise.getByRole("button", { name: "Save" }).click();

  await expect(
    firstExercise.locator(".exercise-card__status .weight-badge"),
  ).toContainText(freeTextWeight);

  const fullLatestWeight = firstExercise.locator(".weight-badge--full");
  await expect(fullLatestWeight).toContainText(
    `${freeTextWeight} [Sets: 2, Reps: 6, Early RPE: ~6-7, Last RPE: ~7-8]`,
  );
  await expect(fullLatestWeight.locator(".weight-value")).toHaveCSS(
    "white-space",
    "normal",
  );
  expect(
    await fullLatestWeight.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);

  await expect
    .poll(async () => {
      const toastBox = await page.locator(".toastify").boundingBox();
      const navigationBox = await page
        .getByTestId("bottom-navigation")
        .boundingBox();
      return (
        toastBox !== null &&
        navigationBox !== null &&
        toastBox.y + toastBox.height <= navigationBox.y
      );
    })
    .toBe(true);

  await page.goto("/#/history");

  await expect(page.getByPlaceholder("Search exercises...")).toBeVisible();
  await expect(page.getByText(/40s; 9 for 95 9 RPE\*/)).toBeVisible();
});

test("shows feedback and preserves input when a weight save fails", async ({
  page,
}) => {
  const pageErrors = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await page.goto("/#/workout?week=0&day=0");

  const firstExercise = page.locator(".exercise-card").first();
  await firstExercise.locator("button").first().click();
  const weightInput = firstExercise.locator('input[id^="weight-"]');
  await weightInput.fill("Will fail 100");

  await page.evaluate(() => {
    const originalTransaction = IDBDatabase.prototype.transaction;
    window.restoreTransactions = () => {
      IDBDatabase.prototype.transaction = originalTransaction;
      delete window.restoreTransactions;
    };
    IDBDatabase.prototype.transaction = () => {
      throw new Error("Forced transaction failure");
    };
  });

  try {
    await firstExercise.getByRole("button", { name: "Save" }).click();

    await expect(
      firstExercise.getByText("Weight was not saved. Try again."),
    ).toBeVisible();
    await expect(page.getByText("Weight save failed")).toBeVisible();
    await expect(page.getByText("Weight saved", { exact: true })).toHaveCount(
      0,
    );
    await expect(weightInput).toHaveValue("Will fail 100");
    expect(pageErrors).toEqual([]);
  } finally {
    await page.evaluate(() => window.restoreTransactions?.());
  }
});

test("stores stable context when optional RPE fields are absent", async ({
  page,
}) => {
  await page.route("**/data.json", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    delete data[0][0].exercises[0].earlyRpe;
    delete data[0][0].exercises[0].lastRpe;
    await route.fulfill({ response, json: data });
  });

  await page.goto("/#/workout?week=0&day=0");

  const firstExercise = page.locator(".exercise-card").first();
  await firstExercise.locator("button").first().click();
  await expect(firstExercise.getByText("N/A", { exact: true })).toHaveCount(2);
  await firstExercise.locator('input[id^="weight-"]').fill("Fallback 145");
  await firstExercise.getByRole("button", { name: "Save" }).click();

  await expect
    .poll(() => getLastWeightRecord(page).then((record) => record?.weight))
    .toBe("Fallback 145 [Sets: 2, Reps: 6, Early RPE: N/A, Last RPE: N/A]");
});

test("reads seeded history and filters it by exercise name", async ({
  page,
}) => {
  await seedWeightRecords(page, [
    {
      id: "45inclinebarbellpress",
      weight: "Legacy 95",
      date: "2025-07-29T12:00:00.000Z",
    },
    {
      id: "45inclinebarbellpress",
      weight: "Legacy 105",
      date: "2025-07-31T12:00:00.000Z",
    },
    {
      id: "legextension",
      weight: "Legacy 70",
      date: "2025-07-30T12:00:00.000Z",
    },
    {
      id: "retiredexercise",
      weight: "Legacy unknown 50",
      date: "2025-07-28T12:00:00.000Z",
    },
  ]);

  await page.goto("/#/workout?week=0&day=0");

  const firstExercise = page.locator(".exercise-card").first();
  await firstExercise.locator("button").first().click();
  await expect(
    firstExercise.locator(".exercise-card__status .weight-badge"),
  ).toContainText("Legacy 105");

  await page.goto("/#/history");

  const search = page.getByPlaceholder("Search exercises...");
  await expect(page.getByText("Legacy 105")).toBeVisible();
  await expect(page.getByText("Legacy 70")).toBeVisible();
  await expect(page.getByText("retiredexercise")).toBeVisible();
  await expect(page.getByText("Legacy unknown 50")).toBeVisible();

  await search.fill("Incline Barbell");

  await expect(page.getByText("Legacy 105")).toBeVisible();
  await expect(page.getByText("Legacy 70")).toBeHidden();
  await expect(page.getByText("Legacy unknown 50")).toBeHidden();

  await search.fill("retiredexercise");

  await expect(page.getByText("Legacy 105")).toBeHidden();
  await expect(page.getByText("Legacy unknown 50")).toBeVisible();
});

test("imports a history backup and skips duplicate imports", async ({
  page,
}) => {
  await page.goto("/#/history");

  const backupFile = createBackupFile([
    {
      id: "45inclinebarbellpress",
      weight: "Imported 95",
      date: "2025-07-29T12:00:00.000Z",
    },
    {
      id: "legextension",
      weight: "Imported 70",
      date: "2025-07-30T12:00:00.000Z",
    },
  ]);

  await page.getByLabel("Import history backup").setInputFiles(backupFile);
  await expect(
    page.getByText("Imported 2 records. No duplicates skipped."),
  ).toBeVisible();
  await expect(page.getByText("Imported 95")).toBeVisible();
  await expect(page.getByText("Imported 70")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Imported 95")).toBeVisible();

  await page.goto("/#/workout?week=0&day=0");
  const firstExercise = page.locator(".exercise-card").first();
  await firstExercise.locator("button").first().click();
  await expect(
    firstExercise.locator(".exercise-card__status .weight-badge"),
  ).toContainText("Imported 95");

  await page.goto("/#/history");

  await page.getByLabel("Import history backup").setInputFiles(backupFile);
  await expect(
    page.getByText("Imported 0 records. Skipped 2 records."),
  ).toBeVisible();
  await expect(page.getByText("2 entries")).toHaveCount(0);
  await expect(page.getByText("1 entry")).toHaveCount(2);
});

test("keeps newer local history marked latest after importing older records", async ({
  page,
}) => {
  await seedWeightRecords(page, [
    {
      id: "45inclinebarbellpress",
      weight: "Newer local 105",
      date: "2025-08-10T12:00:00.000Z",
    },
  ]);

  await page.goto("/#/history");

  const backupFile = createBackupFile([
    {
      id: "45inclinebarbellpress",
      weight: "Older imported 95",
      date: "2025-07-29T12:00:00.000Z",
    },
  ]);

  await page.getByLabel("Import history backup").setInputFiles(backupFile);
  await expect(
    page.getByText("Imported 1 record. No duplicates skipped."),
  ).toBeVisible();

  const exerciseGroup = page.locator(".accordion-item").filter({
    hasText: "45° Incline Barbell Press",
  });
  await exerciseGroup
    .getByRole("button", { name: /45° Incline Barbell Press/ })
    .click();

  const entries = exerciseGroup.locator(".weight-entry");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Newer local 105");
  await expect(entries.first()).toContainText("Latest");

  const olderImportedEntry = entries.filter({ hasText: "Older imported 95" });
  await expect(olderImportedEntry).toBeVisible();
  await expect(olderImportedEntry).not.toContainText("Latest");
});

test("preserves same-timestamp history order when marking latest", async ({
  page,
}) => {
  await seedWeightRecords(page, [
    {
      id: "45inclinebarbellpress",
      weight: "Same time first 105",
      date: "2025-08-10T12:00:00.000Z",
    },
    {
      id: "45inclinebarbellpress",
      weight: "Same time second 95",
      date: "2025-08-10T12:00:00.000Z",
    },
  ]);

  await page.goto("/#/history");

  const exerciseGroup = page.locator(".accordion-item").filter({
    hasText: "45° Incline Barbell Press",
  });
  await exerciseGroup
    .getByRole("button", { name: /45° Incline Barbell Press/ })
    .click();

  const entries = exerciseGroup.locator(".weight-entry");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Same time first 105");
  await expect(entries.first()).toContainText("Latest");

  const secondEntry = entries.filter({ hasText: "Same time second 95" });
  await expect(secondEntry).toBeVisible();
  await expect(secondEntry).not.toContainText("Latest");
});

test("exports a history backup file", async ({
  browserName,
  page,
}, testInfo) => {
  test.skip(
    browserName !== "chromium",
    "Blob download coverage runs once in Chromium.",
  );

  await seedWeightRecords(page, [
    {
      id: "45inclinebarbellpress",
      weight: "Exported 95",
      date: "2025-07-29T12:00:00.000Z",
    },
    {
      id: "legextension",
      weight: "Exported 70",
      date: "2025-07-30T12:00:00.000Z",
    },
  ]);

  await page.goto("/#/history");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^hiit-history-backup-\d{4}-\d{2}-\d{2}\.json$/,
  );

  const backupPath = testInfo.outputPath("history-backup.json");
  await download.saveAs(backupPath);
  await clearWeightRecords(page);
  await page.reload();
  await expect(page.getByText("No history yet")).toBeVisible();

  await page.getByLabel("Import history backup").setInputFiles(backupPath);
  await expect(
    page.getByText("Imported 2 records. No duplicates skipped."),
  ).toBeVisible();
  await expect(page.getByText("Exported 95")).toBeVisible();
  await expect(page.getByText("Exported 70")).toBeVisible();
});

test("cleans up database update listeners across route transitions", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const listeners = new Set();
    const addEventListener = window.addEventListener.bind(window);
    const removeEventListener = window.removeEventListener.bind(window);

    window.addEventListener = (type, listener, options) => {
      if (type === "dbUpdated") {
        listeners.add(listener);
      }
      addEventListener(type, listener, options);
    };

    window.removeEventListener = (type, listener, options) => {
      if (type === "dbUpdated") {
        listeners.delete(listener);
      }
      removeEventListener(type, listener, options);
    };

    window.getDbUpdatedListenerCount = () => listeners.size;
  });

  await page.goto("/#/workout?week=0&day=0");
  await expect(page.locator(".exercise-card").first()).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.getDbUpdatedListenerCount()))
    .toBe(await page.locator(".exercise-card").count());

  await page.goto("/#/history");
  await expect(page.getByPlaceholder("Search exercises...")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.getDbUpdatedListenerCount()))
    .toBe(1);

  await page.goto("/#/directory");
  await expect(
    page.getByRole("heading", { name: "Program Week 1", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.getDbUpdatedListenerCount()))
    .toBe(0);
});
