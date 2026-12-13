"use strict";

const STORAGE_KEY = "personal-planner-v1";
const offlineFile = location.protocol === "file:";
const ENTRY_DRAG_TYPE = "application/x-planner-entry";
const PAST_TASK_ERROR = "Выберите время, которое ещё не прошло, или более поздний день.";
const DAY_MS = 86_400_000;
const OVERVIEW_START_HOUR = 8;
const OVERVIEW_END_HOUR = 23;
const BACKUP_FORMAT = "personal-planner-backup";
const backupEntryFields = ["id", "type", "title", "categoryId", "date", "startTime", "endTime", "note", "repeat", "completed", "completedDates", "cancelled"];
const IMPORT_FORMAT = "planner-import";
const importFields = new Set(["type", "title", "category", "date", "startTime", "endTime", "note", "repeat"]);
const repeatDays = { none: 0, daily: 1, weekly: 7 };
const repeatLabels = { daily: "Каждый день", weekly: "Каждую неделю" };
const childrenCategory = { id: "default-children", name: "Дети" };
const listSections = {
  overdue: "Просрочено", today: "Сегодня", upcoming: "Предстоящие",
  undated: "Без даты", completed: "Выполненные", cancelled: "Отменённые",
};
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const titleOrder = new Intl.Collator("ru");
const types = { task: "Задача", meeting: "Встреча", event: "Мероприятие" };
const fieldLabels = { startTime: "начала", endTime: "окончания" };
const element = (id) => document.getElementById(id);
const form = element("entry-form");
const editor = element("editor");
const calendarView = element("calendar-view");
const importDialog = element("import-dialog");
const importText = element("import-text");
const restoreDialog = element("restore-dialog");
const restoreFile = element("restore-file");
const backupMenu = element("backup-menu");
const datePicker = element("date-picker");
const confirmation = element("confirmation");
const moveDialog = element("move-dialog");
const moveForm = element("move-form");
const moveDate = element("move-date");
const moveTime = element("move-time");
const categoryManager = element("category-manager");
const categoryForm = element("category-form");
const categoryFilter = element("category-filter");
const fields = ["type", "title", "categoryId", "date", "startTime", "endTime", "note", "repeat"];
let state;
let savedDocument;
let memoryOnly = false;
let screen = "calendar";
let selectedDate = localToday();
let calendarMode = "week";
let renamedCategoryId = null;
let editedEntry;
let pickerMonth;
let initialValues;
let returnFocus;
let confirmAction;
let movingEntryId;
let draggedEntry;
let dropTarget;
let saving = false;
let importPreview;
let restorePreview;
let restoreRevision = 0;

function showMessage(target, message) {
  target.textContent = message;
  target.hidden = !message;
}

function showOfflineNotice() {
  if (!offlineFile) return;
  const message = memoryOnly
    ? "Этот браузер запретил автосохранение. Чтобы не потерять записи, скачайте JSON-копию перед закрытием страницы."
    : "Офлайн-версия. Для переноса записей или смены места хранения HTML скачайте JSON-копию.";
  const notice = element("offline-notice");
  notice.classList.toggle("requires-backup", memoryOnly);
  showMessage(notice, message);
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function displayDate(date) {
  return date ? date.split("-").reverse().join(".") : "";
}

function normalizeDate(value) {
  const date = value.trim();
  return /^\d{2}\.\d{2}\.\d{4}$/.test(date) ? date.split(".").reverse().join("-") : date;
}

function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000")) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function localToday(now = new Date()) {
  return [String(now.getFullYear()).padStart(4, "0"), ...[now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))].join("-");
}

function localTime(now = new Date()) {
  return timeAt(now.getHours() * 60 + now.getMinutes());
}

function taskCanStart(date, time, now = new Date()) {
  const today = localToday(now);
  return date > today || (date === today && (!time || time >= localTime(now)));
}

function validTime(time) {
  return typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
}

function calendarDate(date) {
  return new Date(`${date}T00:00:00Z`);
}

function shiftDate(date, days) {
  const changed = calendarDate(date);
  changed.setUTCDate(changed.getUTCDate() + days);
  if (changed.getUTCFullYear() < 1 || changed.getUTCFullYear() > 9999) return null;
  return changed.toISOString().slice(0, 10);
}

function weekStart(date) {
  return shiftDate(date, -((calendarDate(date).getUTCDay() + 6) % 7));
}

function daysBetween(first, last) {
  return (calendarDate(last) - calendarDate(first)) / DAY_MS;
}

function datesInRange(series, from, to) {
  const step = repeatDays[series.repeat];
  const offset = Math.max(0, Math.ceil(daysBetween(series.date, from) / step) * step);
  const dates = [];
  for (let date = shiftDate(series.date, offset); date && date <= to; date = shiftDate(date, step)) dates.push(date);
  return dates;
}

function expandEntries(entries, from, to, includeCompleted = false) {
  return entries.flatMap((entry) => {
    if (entry.repeat === "none") return [entry];
    const completed = new Set(entry.completedDates);
    const dates = datesInRange(entry, from, to);
    const represented = includeCompleted ? new Set([...dates, ...completed]) : dates;
    return Array.from(represented, (date) => ({ ...entry, date, completed: completed.has(date), series: entry }));
  });
}

function entryErrors(entry) {
  const errors = {};
  if (typeof entry.title !== "string" || !entry.title || [...entry.title].length > 120) {
    errors.title = "Введите название длиной от 1 до 120 символов.";
  }
  if (typeof entry.note !== "string" || [...entry.note].length > 2000) {
    errors.note = "В заметке должно быть не больше 2 000 символов.";
  }
  if (entry.date !== null && (typeof entry.date !== "string" || !validDate(entry.date))) {
    errors.date = "Введите существующую дату в формате ДД.ММ.ГГГГ.";
  }
  if (entry.date === null && entry.repeat !== "none") errors.date = "Укажите дату первого случая серии.";
  for (const name of ["startTime", "endTime"]) {
    const time = entry[name];
    if (time === null) continue;
    if (!entry.date) errors[name] = "Для времени нужна дата записи.";
    else if (entry.type === "task" && name === "endTime") errors[name] = "У задачи можно указать только время начала.";
    else if (!validTime(time)) errors[name] = `Укажите время ${fieldLabels[name]} в формате ЧЧ:ММ.`;
  }
  if (entry.endTime && !errors.endTime && (!entry.startTime || (!errors.startTime && entry.endTime <= entry.startTime))) {
    errors.endTime = "Укажите начало и выберите окончание позже него.";
  }
  return errors;
}

function onlyFields(value, fields) {
  return Object.keys(value).every((key) => fields.includes(key));
}

function validDocument(value) {
  if (value?.format !== BACKUP_FORMAT || value.version !== 1 ||
      !Array.isArray(value.categories) || !Array.isArray(value.entries) || !onlyFields(value, ["format", "version", "categories", "entries"])) return false;

  const categoryIds = new Set();
  const categoryNames = new Set();
  for (const category of value.categories) {
    if (!category || typeof category.id !== "string" || !category.id.trim() || categoryIds.has(category.id) ||
        typeof category.name !== "string" || category.name !== category.name.trim() || !validCategoryName(category.name) ||
        categoryNames.has(categoryKey(category.name)) || !onlyFields(category, ["id", "name"])) return false;
    categoryIds.add(category.id);
    categoryNames.add(categoryKey(category.name));
  }

  const ids = new Set();
  for (const entry of value.entries) {
    if (!entry || typeof entry.id !== "string" || !entry.id.trim() || ids.has(entry.id) ||
        typeof entry.type !== "string" || !Object.hasOwn(types, entry.type) || (entry.categoryId !== null && !categoryIds.has(entry.categoryId)) ||
        typeof entry.repeat !== "string" || !Object.hasOwn(repeatDays, entry.repeat) || !Array.isArray(entry.completedDates) ||
        (Object.hasOwn(entry, "cancelled") && typeof entry.cancelled !== "boolean") ||
        typeof entry.completed !== "boolean" || (entry.completed && (entry.type !== "task" || entry.repeat !== "none")) ||
        (entry.cancelled && entry.repeat !== "none") ||
        Object.keys(entryErrors(entry)).length || entry.title !== entry.title.trim() || !onlyFields(entry, backupEntryFields)) return false;
    if (!validCompletedDates(entry)) return false;
    ids.add(entry.id);
  }
  return true;
}

function validCompletedDates(entry) {
  if (entry.repeat === "none" || entry.type !== "task") return entry.completedDates.length === 0;
  const dates = new Set(entry.completedDates);
  return dates.size === entry.completedDates.length && [...dates].every((date) =>
    typeof date === "string" && validDate(date) && date >= entry.date && daysBetween(entry.date, date) % repeatDays[entry.repeat] === 0);
}

function categoryKey(name) {
  return name.toLocaleLowerCase("ru");
}

function validCategoryName(name) {
  return name && [...name].length <= 40 && categoryKey(name) !== categoryKey("Без категории");
}

function availableCategories(categories = state.categories) {
  const hasChildren = categories.some((category) => category.id === childrenCategory.id ||
    categoryKey(category.name) === categoryKey(childrenCategory.name));
  return hasChildren ? categories : [childrenCategory, ...categories];
}

function decodeBackup(text) {
  let value;
  try {
    value = JSON.parse(text.trimStart());
  } catch {
    return { error: "Файл содержит неверный JSON. Выберите сохранённую резервную копию." };
  }
  if (value?.format !== BACKUP_FORMAT) return { error: "Файл не является резервной копией планировщика." };
  if (value.version !== 1) return { error: "Версия резервной копии не поддерживается." };
  if (!validDocument(value)) return { error: "В копии есть несовместимые записи, категории или отметки выполнения." };
  return { data: value };
}

function showAvailableData() {
  element("add").disabled = false;
  element("open-import").disabled = false;
  element("download-backup").disabled = false;
  element("workspace-toolbar").hidden = false;
  renderCategoryFilter();
  showScreen(screen);
}

function readStorage() {
  const alert = element("storage-error");
  try {
    savedDocument = localStorage.getItem(STORAGE_KEY);
  } catch {
    if (!offlineFile) {
      showMessage(alert, "Браузер заблокировал доступ к сохранённым записям. Разрешите хранение данных для этой страницы и откройте её снова.");
      return;
    }
    savedDocument = null;
    memoryOnly = true;
  }
  showOfflineNotice();
  element("restore-backup").disabled = false;
  const initial = savedDocument === null
    ? { format: BACKUP_FORMAT, version: 1, categories: [childrenCategory], entries: [] }
    : decodeBackup(savedDocument).data;
  if (initial) {
    state = initial;
    showAvailableData();
  } else {
    showMessage(alert, "Сохранённые данные повреждены или имеют неподдерживаемый формат. Используйте «Восстановить из файла», если у вас есть резервная копия.");
  }
}

async function saveState(next, errorTarget, successMessage, { restore = false } = {}) {
  if (saving) return false;
  const updated = restore ? next : { ...next, categories: availableCategories(next.categories) };
  saving = true;
  const activeForm = document.querySelector("dialog[open] form");
  const editorFocus = activeForm ? document.activeElement : null;
  if (activeForm) activeForm.inert = true;
  showMessage(errorTarget, "");
  showMessage(element("status"), "");
  try {
    const write = () => {
      const serialized = JSON.stringify(updated);
      if (!memoryOnly) {
        try {
          if (localStorage.getItem(STORAGE_KEY) !== savedDocument) return false;
          localStorage.setItem(STORAGE_KEY, serialized);
        } catch (error) {
          if (!offlineFile || error.name !== "SecurityError") throw error;
          memoryOnly = true;
          showOfflineNotice();
        }
      }
      savedDocument = serialized;
      return true;
    };
    let written;
    try {
      written = !memoryOnly && navigator.locks ? await navigator.locks.request(STORAGE_KEY, write) : write();
    } catch (error) {
      if (!offlineFile || error.name !== "SecurityError") throw error;
      written = write();
    }
    if (!written) {
      const hint = restore ? "Обновите страницу и снова выберите файл." : "Скопируйте введённый текст и обновите страницу.";
      showMessage(errorTarget, `Сохранённые записи изменились в другой вкладке. ${hint}`);
      return false;
    }
    state = updated;
    showMessage(element("storage-error"), "");
    if (restore) {
      categoryFilter.value = "";
      showAvailableData();
    } else {
      renderScreen();
    }
    showMessage(element("status"), successMessage);
    return true;
  } catch (error) {
    const message = error.name === "QuotaExceededError"
      ? "Не удалось сохранить записи: хранилище браузера переполнено."
      : "Не удалось сохранить записи: хранилище браузера недоступно.";
    showMessage(errorTarget, message);
    return false;
  } finally {
    if (activeForm) activeForm.inert = false;
    editorFocus?.focus();
    saving = false;
  }
}

function detailsFor(entry, inCalendar) {
  const range = entry.startTime && (entry.endTime ? `${entry.startTime}–${entry.endTime}` : entry.startTime);
  const details = inCalendar && range ? [range, types[entry.type]] : [types[entry.type]];
  if (!inCalendar) details.push(displayDate(entry.date) || "Без даты");
  if (inCalendar && entry.type !== "task" && !entry.startTime) details.push("Весь день");
  if (!inCalendar && range) details.push(range);
  const category = state.categories.find(({ id }) => id === entry.categoryId);
  if (category) details.push(category.name);
  if (entry.series) details.push(repeatLabels[entry.repeat]);
  if (entry.cancelled) details.unshift("Отменено");
  else if (entry.completed) details.push("Выполнена");
  return details.join(" · ");
}

function rowId(entry, action) {
  return entry.series ? `occurrence-${action}-${entry.id}-${entry.date}` : `${action}-${entry.id}`;
}

function setCompletion(entry, completed) {
  if (!entry.series) return { ...entry, completed };
  const { series, date } = entry;
  const completedDates = completed ? [...series.completedDates, date].sort() : series.completedDates.filter((day) => day !== date);
  return { ...series, completedDates };
}

function entryRows(entries, inCalendar, { fallbackFocus = "add", prefix = "" } = {}) {
  const template = element("entry-row");
  return entries.map((entry) => {
    const source = entry.series ?? entry;
    const row = template.content.firstElementChild.cloneNode(true);
    row.classList.toggle("cancelled-entry", Boolean(entry.cancelled));
    const open = row.querySelector(".entry-title");
    const action = row.querySelector(".entry-action");
    if (entry.cancelled || (inCalendar && entry.completed)) {
      const completedTitle = document.createElement("s");
      completedTitle.textContent = entry.title;
      open.append(completedTitle);
    } else {
      open.textContent = entry.title;
    }
    open.id = prefix + rowId(entry, "entry");
    if (entry.series) open.setAttribute("aria-label", `Изменить серию «${entry.title}», ${displayDate(entry.date)}`);
    const edit = () => openEditor(source, { focusId: open.id });
    open.addEventListener("click", edit);
    const details = detailsFor(entry, inCalendar);
    const description = row.querySelector(".entry-details");
    description.textContent = details;
    if (inCalendar) {
      row.addEventListener("click", (event) => {
        if (!event.target.closest("button, label")) edit();
      });
      if (entry.startTime) {
        open.title = `${entry.title} · ${details}`;
        description.textContent = entry.cancelled ? "Отменено" : details;
      }
    }
    const canComplete = entry.type === "task" && !entry.cancelled;
    const canMove = !inCalendar && !entry.series;
    row.querySelector(".entry-buttons").hidden = !canComplete && !canMove;
    if (canComplete) {
      const label = row.querySelector(".completion-control");
      label.hidden = false;
      action.checked = entry.completed;
      const taskLabel = entry.series ? `${entry.title}, ${displayDate(entry.date)}` : entry.title;
      action.setAttribute("aria-label", `Выполнена: ${taskLabel}`);
      action.id = prefix + rowId(entry, "action");
      action.addEventListener("change", async () => {
        const completed = action.checked;
        const entries = replaceEntry(setCompletion(entry, completed));
        const message = completed ? "Задача выполнена." : "Задача возвращена в открытые.";
        if (await saveState({ ...state, entries }, element("storage-error"), message)) {
          (element(action.id) || element(fallbackFocus)).focus();
        } else {
          action.checked = entry.completed;
        }
      });
    }
    if (canMove) {
      const move = row.querySelector(".entry-move");
      move.hidden = false;
      move.id = `${prefix}move-${entry.id}`;
      move.setAttribute("aria-label", `Перенести: ${entry.title}`);
      move.addEventListener("click", () => openMoveDialog(entry));
    }
    if (!entry.series && (inCalendar || fallbackFocus === "undated-summary")) enableEntryDrag(row, entry);
    return row;
  });
}

function openMoveDialog(entry) {
  if (saving) return;
  movingEntryId = entry.id;
  const today = localToday();
  moveDate.min = entry.type === "task" ? today : "0001-01-01";
  moveDate.value = entry.date && entry.date >= moveDate.min ? entry.date : today;
  moveDate.setAttribute("aria-invalid", "false");
  element("move-time-field").hidden = entry.type !== "task";
  moveTime.value = entry.type === "task" ? entry.startTime ?? "" : "";
  moveTime.setAttribute("aria-invalid", "false");
  updateMoveTimeLimit();
  element("move-task-name").textContent = entry.title;
  showMessage(element("move-error"), "");
  moveDialog.showModal();
}

function updateMoveTimeLimit() {
  const now = new Date();
  moveTime.min = moveDate.value === localToday(now) ? localTime(now) : "";
}

function canMoveTo(entry, date, time) {
  return entry.type !== "task" || taskCanStart(date, time);
}

async function moveEntry(id, date, errorTarget, time) {
  const entry = state.entries.find((item) => item.id === id);
  if (!entry || entry.repeat !== "none" || saving) return false;
  const startTime = time === undefined ? entry.startTime : time;
  const error = !validDate(date) ? "Выберите существующую дату." : !canMoveTo(entry, date, startTime) ? PAST_TASK_ERROR : "";
  if (error) {
    showMessage(errorTarget, error);
    return false;
  }
  const entries = replaceEntry({ ...entry, date, startTime });
  if (!await saveState({ ...state, entries }, errorTarget, `Запись перенесена на ${displayDate(date)}.`)) return false;
  showMessage(element("drop-error"), "");
  if (screen === "calendar" && selectedDate !== date) {
    selectedDate = date;
    renderScreen();
  }
  return true;
}

function timeFromPointer(event, timeline) {
  const { top, height } = timeline.getBoundingClientRect();
  const minutes = Math.floor((event.clientY - top) / height * 1440 + 0.000001);
  return timeAt(Math.max(0, Math.min(1439, minutes)));
}

function timeForDrop(event, entry) {
  const timeline = event.target.closest(".day-time")?.querySelector(".hour-slots");
  return timeline && entry.type === "task" ? timeFromPointer(event, timeline) : entry.startTime;
}

function setDropTarget(target) {
  dropTarget?.classList.remove("drop-target");
  dropTarget = target;
  dropTarget?.classList.add("drop-target");
}

function enableEntryDrag(row, entry) {
  row.draggable = true;
  const title = row.querySelector(".entry-title");
  title.draggable = true;
  row.addEventListener("dragstart", (event) => {
    if (saving || (event.target !== row && event.target !== title)) {
      event.preventDefault();
      return;
    }
    draggedEntry = entry;
    event.dataTransfer.setData(ENTRY_DRAG_TYPE, entry.id);
    event.dataTransfer.effectAllowed = "move";
    showMessage(element("drop-error"), "");
  });
  row.addEventListener("dragend", () => {
    draggedEntry = null;
    setDropTarget(null);
  });
}

function enableDayDrop(target, date) {
  target.addEventListener("dragover", (event) => {
    if (!draggedEntry) return;
    const allowed = canMoveTo(draggedEntry, date, timeForDrop(event, draggedEntry));
    event.preventDefault();
    event.dataTransfer.dropEffect = allowed ? "move" : "none";
    setDropTarget(allowed ? target : null);
  });
  target.addEventListener("dragleave", (event) => {
    if (dropTarget === target && !target.contains(event.relatedTarget)) setDropTarget(null);
  });
  target.addEventListener("drop", async (event) => {
    if (!draggedEntry || event.dataTransfer.getData(ENTRY_DRAG_TYPE) !== draggedEntry.id) return;
    event.preventDefault();
    const { id } = draggedEntry;
    const time = timeForDrop(event, draggedEntry);
    draggedEntry = null;
    setDropTarget(null);
    if (await moveEntry(id, date, element("drop-error"), time)) element(`entry-${id}`)?.focus({ preventScroll: true });
  });
}

function compare(first, second) {
  return first === second ? 0 : first < second ? -1 : 1;
}

function withinDay(first, second) {
  return compare(first.startTime || "", second.startTime || "") ||
    titleOrder.compare(first.title, second.title) || compare(first.id, second.id);
}

function listSection(entry, today) {
  if (entry.cancelled) return "cancelled";
  if (entry.completed) return "completed";
  if (!entry.date) return "undated";
  if (entry.date === today) return "today";
  if (entry.date > today) return "upcoming";
  return entry.type === "task" ? "overdue" : null;
}

function emptyMessage(context) {
  return categoryFilter.value
    ? `${context} Смените фильтр, чтобы увидеть записи из других категорий.`
    : `${context} Нажмите «Добавить», чтобы создать запись.`;
}

function renderList(entries) {
  const today = localToday();
  const first = shiftDate(today, -30) ?? "0001-01-01";
  const last = shiftDate(today, 30) ?? "9999-12-31";
  const visible = expandEntries(entries, first, last, true);
  const groups = new Map(Object.keys(listSections).map((section) => [section, []]));
  for (const entry of visible) groups.get(listSection(entry, today))?.push(entry);

  const content = document.createDocumentFragment();
  for (const [section, group] of groups) {
    if (!group.length) continue;
    const pane = document.createElement("section");
    const heading = document.createElement("h3");
    const rows = document.createElement("ul");
    pane.dataset.section = section;
    heading.textContent = listSections[section];
    rows.className = "entries";
    const dateOrder = section === "completed" || section === "cancelled" ? -1 : 1;
    group.sort((first, second) => dateOrder * compare(first.date || "", second.date || "") || withinDay(first, second));
    rows.append(...entryRows(group, false));
    pane.append(heading, rows);
    content.append(pane);
  }
  const message = content.childElementCount ? "" : emptyMessage("В списке нет записей.");
  element("entries").replaceChildren(content);
  showMessage(element("empty"), message);
}

function minutesOf(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return 60 * hours + minutes;
}

function timeAt(minutes) {
  return [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function hourLabels(first = 0, last = 23, compact = false) {
  const labels = document.createElement("ol");
  labels.className = "hour-labels";
  labels.setAttribute("aria-hidden", "true");
  for (let hour = first; hour <= last; hour++) {
    const label = document.createElement("li");
    const time = timeAt(hour * 60);
    if (compact) {
      const minutes = document.createElement("span");
      minutes.textContent = time.slice(2);
      label.append(time.slice(0, 2), minutes);
    } else {
      label.textContent = time;
    }
    labels.append(label);
  }
  return labels;
}

function hourSlots(date, selected, now) {
  const slots = document.createElement("div");
  slots.className = "hour-slots";
  const available = [];
  for (let hour = 0; hour < 24; hour++) {
    const time = timeAt(hour * 60);
    const slot = document.createElement("button");
    slot.type = "button";
    slot.className = "hour-slot";
    slot.id = `slot-${date}-${hour}`;
    slot.tabIndex = -1;
    slot.setAttribute("aria-label", `Добавить запись, ${displayDate(date)}, ${time}`);
    if (taskCanStart(date, timeAt(hour * 60 + 59), now)) available.push(slot);
    else slot.setAttribute("aria-disabled", "true");
    slot.addEventListener("click", (event) => {
      const currentTime = localTime();
      const keyboardTime = date === localToday() && currentTime.slice(0, 2) === time.slice(0, 2) ? currentTime : time;
      const chosen = event.detail ? timeFromPointer(event, slots) : keyboardTime;
      if (!taskCanStart(date, chosen)) {
        showMessage(element("drop-error"), PAST_TASK_ERROR);
        return;
      }
      showMessage(element("drop-error"), "");
      openEditor(null, { date, startTime: chosen, focusId: slot.id });
    });
    slots.append(slot);
  }
  if (selected && available.length) available[0].tabIndex = 0;
  slots.addEventListener("keydown", (event) => {
    const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const index = available.indexOf(event.target);
    const next = available[index + direction];
    if (!direction || index < 0 || !next) return;
    event.preventDefault();
    event.target.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });
  return slots;
}

function timedGroups(entries, first, last, minimum) {
  const groups = [];
  let group;
  for (const [index, entry] of entries.entries()) {
    const actualStart = minutesOf(entry.startTime);
    const start = Math.max(first, actualStart);
    const actualEnd = entry.endTime ? minutesOf(entry.endTime) : actualStart;
    const end = Math.min(last, Math.max(start + minimum, actualEnd));
    if (!group || start >= group.end) {
      group = { end, lanes: [], cards: [] };
      groups.push(group);
    }
    let lane = group.lanes.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) lane = group.lanes.length;
    group.lanes[lane] = end;
    group.end = Math.max(group.end, end);
    group.cards.push({ index, start, end, lane });
  }
  return groups;
}

function placeTimedCard(card, start, end, lane, laneCount, first, last) {
  card.style.setProperty("--event-top", `${100 * (start - first) / (last - first)}%`);
  card.style.setProperty("--event-height", `${100 * (end - start) / (last - first)}%`);
  card.style.setProperty("--event-left", `${100 * lane / laneCount}%`);
  card.style.setProperty("--event-width", `${100 / laneCount}%`);
}

function timedRows(entries, { first = 0, last = 1440, overview = false } = {}) {
  const rows = document.createElement("ul");
  rows.className = overview ? "overview-entries" : "entries timed-entries";
  const cards = overview ? entries.map((entry) => {
    const card = document.createElement("li");
    card.textContent = `${entry.startTime} ${entry.title}`;
    card.title = `${entry.title} · ${detailsFor(entry, true)}`;
    if (entry.cancelled || entry.completed) {
      card.classList.add("inactive-entry");
      card.setAttribute("aria-label", card.title);
    }
    return card;
  }) : entryRows(entries, true);
  const groups = timedGroups(entries, first, overview ? last : Infinity, overview ? 60 : 40);
  for (const { cards: placed, lanes } of groups) {
    for (const { index, start, end, lane } of placed) {
      placeTimedCard(cards[index], start, end, lane, lanes.length, first, last);
      rows.append(cards[index]);
    }
  }
  rows.style.setProperty("--event-lanes", groups.reduce((count, item) => Math.max(count, item.lanes.length), 1));
  rows.style.setProperty("--event-overrun", Math.max(0, ((groups.at(-1)?.end ?? 0) - 1440) / 60));
  return rows;
}

function inOverview(entry, first, last) {
  return entry.startTime && minutesOf(entry.startTime) < last &&
    (minutesOf(entry.startTime) >= first || (entry.endTime && minutesOf(entry.endTime) > first));
}

function renderDayOverview(entries) {
  const first = OVERVIEW_START_HOUR * 60;
  const last = OVERVIEW_END_HOUR * 60;
  const timed = entries.filter(({ startTime }) => startTime);
  const inRange = timed.filter((entry) => inOverview(entry, first, last));
  const timeline = document.createElement("div");
  timeline.className = "overview-timeline";
  timeline.style.setProperty("--overview-hours", OVERVIEW_END_HOUR - OVERVIEW_START_HOUR);
  timeline.append(hourLabels(OVERVIEW_START_HOUR, OVERVIEW_END_HOUR), timedRows(inRange, { first, last, overview: true }));

  const overview = element("day-overview");
  overview.replaceChildren(timeline);
  if (entries.length) {
    const agenda = document.createElement("ul");
    agenda.className = "entries day-agenda";
    agenda.setAttribute("aria-label", "Записи выбранного дня");
    agenda.append(...entryRows(entries, true, { fallbackFocus: "today", prefix: "agenda-" }));
    overview.append(agenda);
  }
}

function openWeekRecord(entry, focusId) {
  openEditor(entry.series ?? entry, { focusId });
}

function openWeekRecords(entries, date, focusId) {
  if (entries.length === 1) {
    openWeekRecord(entries[0], focusId);
    return;
  }
  const dialog = element("week-records");
  element("week-records-title").textContent = dateFormat.format(calendarDate(date));
  element("week-record-options").replaceChildren(...entries.map((entry) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${entry.startTime ? `${entry.startTime} ` : ""}${entry.title}`;
    button.addEventListener("click", () => {
      dialog.close();
      openWeekRecord(entry, focusId);
    });
    row.append(button);
    return row;
  }));
  dialog.showModal();
}

function appendWeekExtra(overview, dates, groups, title, prefix) {
  if (!groups.some((entries) => entries.length)) return;
  const label = document.createElement("p");
  label.className = "overview-summary";
  label.textContent = title;
  const row = document.createElement("div");
  row.className = "week-extra";
  row.append(document.createElement("span"));
  groups.forEach((entries, index) => {
    const cell = document.createElement("div");
    if (entries.length) {
      const date = dates[index];
      const button = document.createElement("button");
      button.type = "button";
      button.id = `${prefix}-${date}`;
      button.textContent = entries.length;
      button.setAttribute("aria-label", `${dateFormat.format(calendarDate(date))}, ${title}, записей: ${entries.length}`);
      button.addEventListener("click", () => openWeekRecords(entries, date, button.id));
      cell.append(button);
    }
    row.append(cell);
  });
  overview.append(label, row);
}

function renderWeekOverview(dates, entriesByDate) {
  const first = OVERVIEW_START_HOUR * 60;
  const last = OVERVIEW_END_HOUR * 60;
  const timeline = document.createElement("div");
  timeline.className = "week-timeline";
  timeline.style.setProperty("--overview-hours", OVERVIEW_END_HOUR - OVERVIEW_START_HOUR);
  timeline.append(hourLabels(OVERVIEW_START_HOUR, OVERVIEW_END_HOUR, true));
  const allDay = [];
  const outside = [];
  const markersByColumn = new Map();
  for (const date of dates) {
    const column = document.createElement("div");
    column.className = "week-track";
    column.dataset.weekDate = date ?? "";
    const entries = entriesByDate.get(date) ?? [];
    const timed = entries.filter((entry) => inOverview(entry, first, last));
    allDay.push(entries.filter(({ startTime }) => !startTime));
    outside.push(entries.filter((entry) => entry.startTime && !inOverview(entry, first, last)));
    const buttons = [];
    for (const { cards, lanes } of timedGroups(timed, first, last, 30)) {
      for (const { index, start, lane } of cards) {
        const entry = timed[index];
        const button = document.createElement("button");
        button.type = "button";
        button.id = rowId(entry, "week-entry");
        button.className = "week-marker";
        button.classList.toggle("week-point", !entry.endTime);
        button.classList.toggle("inactive-entry", Boolean(entry.cancelled || entry.completed));
        button.setAttribute("aria-label", `${entry.title} · ${detailsFor(entry, false)}`);
        const end = entry.endTime ? Math.min(last, minutesOf(entry.endTime)) : start;
        placeTimedCard(button, start, end, lane, lanes.length, first, last);
        column.append(button);
        buttons.push({ entry, button });
      }
    }
    markersByColumn.set(column, buttons);
    timeline.append(column);
  }
  let touchPoint;
  timeline.addEventListener("pointerup", (event) => {
    touchPoint = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
  });
  timeline.addEventListener("click", (event) => {
    // Chrome may retarget taps near small buttons. Use the actual touch coordinates.
    const point = event.detail ? touchPoint : null;
    touchPoint = null;
    const target = point ? document.elementFromPoint(point.x, point.y) : event.target;
    const column = target?.closest(".week-track");
    const buttons = markersByColumn.get(column);
    if (!buttons?.length) return;
    const hit = buttons.find(({ button }) => button === target);
    if (hit) {
      openWeekRecord(hit.entry, hit.button.id);
      return;
    }
    const y = point?.y ?? event.clientY;
    const nearby = buttons.filter(({ button }) => {
      const { top, bottom } = button.getBoundingClientRect();
      return y >= top - 18 && y <= bottom + 18;
    });
    if (nearby.length) openWeekRecords(nearby.map(({ entry }) => entry), column.dataset.weekDate, nearby[0].button.id);
  });
  const overview = element("week-overview");
  overview.replaceChildren(timeline);
  appendWeekExtra(overview, dates, allDay, "Весь день", "week-all-day");
  appendWeekExtra(overview, dates, outside, "Вне обзора", "week-outside");
}

function renderMonthOverview(entries, today) {
  const first = monthStart(selectedDate);
  const next = monthStart(first, 1);
  const last = next ? shiftDate(next, -1) : "9999-12-31";
  const counts = new Map();
  for (const { date, cancelled } of expandEntries(entries, first, last)) {
    if (date && date >= first && date <= last && !cancelled) counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  const content = document.createDocumentFragment();
  for (const weekday of weekdays) {
    const label = document.createElement("span");
    label.className = "month-weekday";
    label.textContent = weekday;
    content.append(label);
  }
  const offset = (calendarDate(first).getUTCDay() + 6) % 7;
  for (let index = 0; index < offset; index++) content.append(document.createElement("span"));
  for (let date = first; date && date <= last; date = shiftDate(date, 1)) {
    const button = document.createElement("button");
    const number = document.createElement("span");
    const count = counts.get(date) ?? 0;
    button.id = `month-day-${date}`;
    button.type = "button";
    button.className = "month-day";
    button.setAttribute("aria-label", `${dateFormat.format(calendarDate(date))}, записей: ${count}`);
    button.setAttribute("aria-pressed", String(date === selectedDate));
    if (date === today) button.setAttribute("aria-current", "date");
    number.textContent = String(calendarDate(date).getUTCDate());
    button.append(number);
    if (count) {
      const badge = document.createElement("span");
      badge.className = "month-count";
      badge.textContent = count > 99 ? "99+" : String(count);
      button.append(badge);
    }
    const day = date;
    button.addEventListener("click", () => {
      setCalendarMode("day", day);
      element("week-title").focus();
    });
    enableDayDrop(button, day);
    content.append(button);
  }
  element("month-overview").replaceChildren(content);
}

function adjacentCalendarDate(direction) {
  if (calendarMode === "month") return monthStart(selectedDate, direction);
  if (calendarMode === "day") return shiftDate(selectedDate, direction);
  const start = weekStart(selectedDate);
  const shifted = shiftDate(start, direction * 7);
  if (!shifted) return null;
  return shiftDate(selectedDate, direction * 7) ?? "9999-12-31";
}

function renderUndated(entries) {
  const undated = entries.filter((entry) => entry.type === "task" && !entry.date && !entry.completed && !entry.cancelled).sort(withinDay);
  element("undated-count").textContent = `(${undated.length})`;
  element("undated-entries").replaceChildren(...entryRows(undated, false, { fallbackFocus: "undated-summary", prefix: "undated-" }));
  showMessage(element("undated-empty"), undated.length ? "" : categoryFilter.value
    ? "В этой категории нет открытых задач без даты."
    : "Открытых задач без даты пока нет.");
}

function renderDayProgress(entries) {
  const tasks = entries.filter(({ type, cancelled }) => type === "task" && !cancelled);
  element("day-progress").hidden = !tasks.length;
  if (!tasks.length) return;
  const completed = tasks.filter(({ completed }) => completed).length;
  const bar = element("day-progress-bar");
  bar.max = tasks.length;
  bar.value = completed;
  element("day-progress-label").textContent = `Выполнено ${completed} из ${tasks.length}`;
}

function renderCalendar(entries) {
  const now = new Date();
  const today = localToday(now);
  const period = { week: ["Предыдущая неделя", "Следующая неделя"], day: ["Предыдущий день", "Следующий день"], month: ["Предыдущий месяц", "Следующий месяц"] }[calendarMode];
  for (const [index, id] of ["previous-week", "next-week"].entries()) {
    const button = element(id);
    button.title = period[index];
    button.setAttribute("aria-label", button.title);
    button.disabled = !adjacentCalendarDate(index ? 1 : -1);
  }
  const monthly = calendarMode === "month";
  const daily = calendarMode === "day";
  if (!daily) element("day-progress").hidden = true;
  element("month-overview").hidden = !monthly;
  if (monthly) {
    element("week-title").textContent = monthFormat.format(calendarDate(selectedDate));
    renderMonthOverview(entries, today);
    return;
  }
  const start = weekStart(selectedDate);
  const dates = weekdays.map((_, index) => shiftDate(start, index));
  const last = dates.findLast(Boolean);
  const visible = expandEntries(entries, start, last).filter(({ date }) => date && date >= start && date <= last);
  const entriesByDate = new Map(dates.map((date) => [date, []]));
  for (const entry of visible) entriesByDate.get(entry.date).push(entry);
  for (const dayEntries of entriesByDate.values()) dayEntries.sort(withinDay);
  element("week-title").textContent = calendarMode === "day" ? dateFormat.format(calendarDate(selectedDate))
    : dateFormat.formatRange(calendarDate(start), calendarDate(last));

  const headers = document.createDocumentFragment();
  const columns = document.createDocumentFragment();
  const allDayLabel = document.createElement("span");
  allDayLabel.className = "all-day-label";
  allDayLabel.textContent = "Весь день";
  columns.append(allDayLabel, hourLabels());
  for (const [index, date] of dates.entries()) {
    if (!date) {
      headers.append(document.createElement("span"));
      continue;
    }
    const isToday = date === today;
    const selected = date === selectedDate;
    const button = document.createElement("button");
    const day = document.createElement("span");
    const number = document.createElement("strong");
    button.id = `day-${date}`;
    button.className = "week-day";
    button.type = "button";
    button.setAttribute("aria-label", dateFormat.format(calendarDate(date)));
    button.setAttribute("aria-pressed", String(selected));
    if (isToday) button.setAttribute("aria-current", "date");
    day.textContent = weekdays[index];
    number.textContent = String(calendarDate(date).getUTCDate());
    button.append(day, number);
    button.addEventListener("click", () => {
      if (calendarMode === "week" && matchMedia("(width < 840px)").matches) {
        setCalendarMode("day", date);
        element("week-title").focus();
      } else {
        selectedDate = date;
        renderScreen();
        element(button.id).focus();
      }
    });
    enableDayDrop(button, date);
    headers.append(button);

    if (daily && !selected) continue;
    const column = document.createElement("div");
    column.className = "day-column";
    column.dataset.date = date;
    column.style.setProperty("--day-column", index + 2);
    column.classList.toggle("selected-day", selected);
    column.setAttribute("aria-labelledby", button.id);
    column.setAttribute("role", "group");
    enableDayDrop(column, date);
    const dayEntries = entriesByDate.get(date) ?? [];
    if (daily) {
      renderDayOverview(dayEntries);
      renderDayProgress(dayEntries);
    }
    const allDay = document.createElement("ul");
    allDay.className = "entries all-day-entries";
    allDay.append(...entryRows(dayEntries.filter((entry) => !entry.startTime), true));
    const timeline = document.createElement("div");
    timeline.className = "day-time";
    timeline.append(hourSlots(date, selected, now), timedRows(dayEntries.filter((entry) => entry.startTime)));
    column.append(allDay, timeline);
    columns.append(column);
  }
  element("week-days").replaceChildren(headers);
  element("week-columns").replaceChildren(columns);
  if (!daily) renderWeekOverview(dates, entriesByDate);
  const empty = daily ? !entriesByDate.get(selectedDate).length : !visible.length;
  showMessage(element("week-empty"), empty ? emptyMessage(daily ? "В этот день записей нет." : "На этой неделе записей нет.") : "");
}

function renderScreen() {
  const filter = categoryFilter.value;
  const entries = filter ? state.entries.filter(({ categoryId }) => `category:${categoryId ?? ""}` === filter) : state.entries;
  renderUndated(entries);
  if (screen === "calendar") renderCalendar(entries);
  else renderList(entries);
}

function showScreen(next) {
  screen = next;
  const calendar = screen === "calendar";
  element("calendar-view").hidden = !calendar;
  element("list-view").hidden = calendar;
  element("show-calendar").setAttribute("aria-pressed", String(calendar));
  element("show-list").setAttribute("aria-pressed", String(!calendar));
  element(calendar ? "entries" : "week-columns").replaceChildren();
  if (!calendar) {
    element("week-overview").replaceChildren();
    element("day-overview").replaceChildren();
    element("month-overview").replaceChildren();
  }
  renderScreen();
}

function setCalendarMode(mode, date = selectedDate, detailed = false) {
  calendarMode = mode;
  selectedDate = date;
  calendarView.dataset.calendarMode = mode;
  calendarView.classList.toggle("show-day-overview", mode === "day");
  calendarView.classList.toggle("show-calendar-details", detailed);
  element("today").setAttribute("aria-pressed", String(mode === "day"));
  element("calendar-week").setAttribute("aria-pressed", String(mode === "week"));
  element("calendar-month").setAttribute("aria-pressed", String(mode === "month"));
  const detail = element("calendar-detail");
  detail.setAttribute("aria-expanded", String(detailed));
  detail.textContent = detailed ? "К обзору" : "Подробно";
  renderScreen();
}

function moveCalendar(direction, control) {
  const next = adjacentCalendarDate(direction);
  if (!next) return;
  selectedDate = next;
  renderScreen();
  if (control.disabled) element("today").focus();
}

function renderCategoryFilter() {
  const selected = categoryFilter.value;
  const categories = availableCategories().map(({ name, id }) => new Option(name, `category:${id}`));
  categoryFilter.replaceChildren(new Option("Все категории", ""), new Option("Без категории", "category:"), ...categories);
  categoryFilter.value = selected;
}

function editCategory(category = null) {
  renamedCategoryId = category?.id ?? null;
  element("category-name").value = category?.name ?? "";
  element("category-name-label").textContent = category ? "Новое имя категории" : "Новая категория";
  element("save-category").textContent = category ? "Переименовать" : "Создать";
  element("cancel-rename").hidden = !category;
  element("category-name").setAttribute("aria-invalid", "false");
  showMessage(element("category-error"), "");
}

function renderCategoryManager() {
  const rows = availableCategories().map((category) => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const rename = document.createElement("button");
    row.className = "entry category-row";
    name.textContent = category.name;
    rename.type = "button";
    rename.textContent = "Переименовать";
    rename.setAttribute("aria-label", `Переименовать категорию «${category.name}»`);
    rename.addEventListener("click", () => {
      editCategory(category);
      element("category-name").focus();
    });
    row.append(name, rename);
    return row;
  });
  element("category-list").replaceChildren(...rows);
}

function replaceEntry(entry) {
  return state.entries.map((item) => item.id === entry.id ? entry : item);
}

function formValues() {
  return fields.map((name) => {
    const input = form.elements[name];
    return input.validity.badInput ? null : input.value;
  });
}

function setFieldErrors(errors) {
  for (const name of ["title", "date", "startTime", "endTime", "note"]) {
    const input = form.elements[name];
    const message = errors[name] || "";
    input.setAttribute("aria-invalid", String(Boolean(message)));
    showMessage(element(`${input.id}-error`), message);
  }
}

function updateTimeFields() {
  const dated = Boolean(form.elements.date.value.trim());
  const canEnd = dated && form.elements.type.value !== "task";
  element("times").hidden = !dated;
  element("end-time-field").hidden = !canEnd;
  form.elements.startTime.disabled = !dated;
  form.elements.endTime.disabled = !canEnd;
  if (!dated) form.elements.startTime.value = "";
  if (!canEnd) form.elements.endTime.value = "";
}

function updateRepeatFields() {
  const repeating = form.elements.repeat.value !== "none";
  element("date-label").textContent = repeating ? "Дата начала" : "Дата";
  element("date-optional").hidden = repeating;
  element("repeat-hint").hidden = !repeating;
  form.elements.date.required = repeating;
}

function openEditor(entry, selection) {
  if (saving) return;
  editedEntry = entry;
  returnFocus = selection?.focusId ?? (entry ? `entry-${entry.id}` : "add");
  const categorySelect = element("entry-category");
  categorySelect.replaceChildren(new Option("Без категории", ""),
    ...availableCategories().map(({ name, id }) => new Option(name, id)));
  const date = selection?.date ?? (screen === "calendar" ? selectedDate : null);
  const values = entry ? { ...entry, date: displayDate(entry.date) }
    : { type: "task", repeat: "none", date: displayDate(date), startTime: selection?.startTime };
  for (const name of fields) form.elements[name].value = values[name] ?? "";
  const series = entry && entry.repeat !== "none";
  element("editor-title").textContent = series ? "Изменить серию" : entry ? "Изменить запись" : "Добавить запись";
  showMessage(element("editor-state"), entry?.cancelled ? "Отменено" : "");
  const remove = element("remove");
  remove.hidden = !entry;
  remove.textContent = series ? "Удалить серию" : "Удалить";
  element("move-record").hidden = !entry || series;
  const cancelRecord = element("cancel-record");
  cancelRecord.hidden = !entry || series;
  cancelRecord.textContent = entry?.cancelled ? "Вернуть запись" : "Отменить запись";
  showMessage(element("save-error"), "");
  setFieldErrors({});
  updateTimeFields();
  updateRepeatFields();
  initialValues = formValues();
  editor.showModal();
}

function closeEditor(focusId = returnFocus) {
  editor.close();
  const target = [element(focusId), element(returnFocus), element("add")].find((item) => item?.getClientRects().length);
  target?.focus();
}

function askConfirmation(title, detail, actionLabel, action) {
  element("confirm-title").textContent = title;
  element("confirm-detail").textContent = detail;
  element("confirm").textContent = actionLabel;
  confirmAction = action;
  confirmation.showModal();
}

function cancelEdit() {
  if (saving) return;
  if (hasDraft()) {
    askConfirmation("Закрыть без сохранения?", "Введённые изменения пропадут.", "Не сохранять", () => closeEditor());
  } else {
    closeEditor();
  }
}

function hasDraft() {
  return formValues().some((value, index) => value !== initialValues[index]);
}

function monthStart(date, shift = 0) {
  const first = calendarDate(`${date.slice(0, 7)}-01`);
  first.setUTCMonth(first.getUTCMonth() + shift);
  return first.getUTCFullYear() >= 1 && first.getUTCFullYear() <= 9999 ? first.toISOString().slice(0, 10) : null;
}

function chooseDate(date) {
  form.elements.date.value = displayDate(date);
  updateTimeFields();
  datePicker.close();
  form.elements.date.focus();
}

function renderDatePicker() {
  const today = localToday();
  const selected = normalizeDate(form.elements.date.value);
  const next = monthStart(pickerMonth, 1);
  const firstWeekday = (calendarDate(pickerMonth).getUTCDay() + 6) % 7;
  element("picker-month").textContent = monthFormat.format(calendarDate(pickerMonth));
  element("picker-prev").disabled = !monthStart(pickerMonth, -1);
  element("picker-next").disabled = !next;
  const days = document.createDocumentFragment();
  for (const weekday of weekdays) {
    const label = document.createElement("span");
    label.className = "picker-weekday";
    label.textContent = weekday;
    days.append(label);
  }
  for (let index = 0; index < firstWeekday; index++) days.append(document.createElement("span"));
  for (let date = pickerMonth; date && date !== next; date = shiftDate(date, 1)) {
    const button = document.createElement("button");
    button.id = `pick-${date}`;
    button.type = "button";
    button.textContent = String(calendarDate(date).getUTCDate());
    button.setAttribute("aria-label", dateFormat.format(calendarDate(date)));
    button.setAttribute("aria-pressed", String(date === selected));
    if (date === today) button.setAttribute("aria-current", "date");
    button.disabled = form.elements.type.value === "task" && date < today && date !== editedEntry?.date;
    button.addEventListener("click", () => chooseDate(date));
    days.append(button);
  }
  element("picker-days").replaceChildren(days);
}

function changePickerMonth(offset, control) {
  const next = monthStart(pickerMonth, offset);
  if (!next) return;
  pickerMonth = next;
  renderDatePicker();
  if (control.disabled) element("picker-today").focus();
}

function importRequest() {
  const example = {
    format: IMPORT_FORMAT,
    version: 1,
    entries: [{
      type: "event", title: "Пробное занятие", category: "Кружки", date: shiftDate(localToday(), 1) ?? localToday(),
      startTime: "17:00", endTime: "18:00", note: "Пример для проверки", repeat: "weekly",
    }],
  };
  return [
    "Подготовь мои записи для планировщика в формате ниже. Верни один объект JSON.",
    "Типы записей — task, meeting, event. Повторы — none, daily, weekly. Дата — ГГГГ-ММ-ДД, время — ЧЧ:ММ.",
    "Обязательные поля — type и title. Категорию, дату и время можно пропустить или указать null. Для повтора нужна дата.",
    "", "```json", JSON.stringify(example, null, 2), "```", "", "Записи для добавления",
  ].join("\n");
}

function importRecord(raw, number) {
  const prefix = `Запись ${number}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { errors: [`${prefix} должна быть объектом с полями.`] };
  }
  const record = {
    type: raw.type,
    title: typeof raw.title === "string" ? raw.title.trim() : raw.title,
    category: typeof raw.category === "string" ? raw.category.trim() : raw.category ?? null,
    date: raw.date ?? null,
    startTime: raw.startTime ?? null,
    endTime: raw.endTime ?? null,
    note: Object.hasOwn(raw, "note") ? raw.note : "",
    repeat: Object.hasOwn(raw, "repeat") ? raw.repeat : "none",
  };
  const validRepeat = typeof record.repeat === "string" && Object.hasOwn(repeatDays, record.repeat);
  const errors = entryErrors({ ...record, repeat: validRepeat ? record.repeat : "none" });
  if (typeof record.type !== "string" || !Object.hasOwn(types, record.type)) errors.type = "Допустимы task, meeting или event.";
  if (!validRepeat) errors.repeat = "Допустимы none, daily или weekly.";
  if (record.category !== null && (typeof record.category !== "string" || !validCategoryName(record.category))) {
    errors.category = "Укажите название категории от 1 до 40 символов. Для записи без категории пропустите поле или укажите null.";
  }
  if (record.date !== null && errors.date) errors.date = "Укажите существующую дату в формате ГГГГ-ММ-ДД.";
  const messages = Object.keys(raw).filter((field) => !importFields.has(field))
    .map((field) => `${prefix}, поле «${field}» — неизвестное поле.`);
  for (const [field, reason] of Object.entries(errors)) messages.push(`${prefix}, поле «${field}» — ${reason}`);
  return { record, errors: messages };
}

function parseImport(text) {
  const source = text.trim();
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```$/i.exec(source);
  let value;
  try {
    value = JSON.parse(fenced ? fenced[1] : source);
  } catch {
    return { errors: [source ? "Не удалось разобрать JSON. Вставьте один объект целиком." : "Вставьте ответ Codex с записями."] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { errors: ["Вставьте один объект JSON с полями format, version и entries."] };
  const unknown = Object.keys(value).find((field) => !["format", "version", "entries"].includes(field));
  if (unknown !== undefined) return { errors: [`Поле «${unknown}» не поддерживается.`] };
  if (value.format !== IMPORT_FORMAT || value.version !== 1) return { errors: ["Нужен формат planner-import версии 1."] };
  if (!Array.isArray(value.entries) || value.entries.length < 1 || value.entries.length > 100) {
    return { errors: ["В поле entries должен быть список из 1–100 записей."] };
  }
  const checked = value.entries.map((raw, index) => importRecord(raw, index + 1));
  return { records: checked.map(({ record }) => record), errors: checked.flatMap(({ errors }) => errors) };
}

function importSignature(entry) {
  return JSON.stringify([entry.type, entry.title, entry.categoryId, entry.date, entry.startTime, entry.endTime, entry.note, entry.repeat]);
}

function prepareImport(records) {
  const names = new Map(availableCategories().map((category) => [categoryKey(category.name), category]));
  const seen = new Set(state.entries.map(importSignature));
  const preview = { added: [], duplicates: [], categories: [] };
  for (const { category, ...record } of records) {
    const key = category === null ? null : categoryKey(category);
    if (key !== null && !names.has(key)) {
      const created = { id: newId(), name: category };
      names.set(key, created);
      preview.categories.push(created);
    }
    const match = names.get(key);
    const entry = { ...record, categoryId: match?.id ?? null, completed: false, completedDates: [], cancelled: false };
    const signature = importSignature(entry);
    const item = { entry, categoryName: match?.name ?? "Без категории" };
    if (seen.has(signature)) {
      preview.duplicates.push(item);
    } else {
      seen.add(signature);
      entry.id = newId();
      preview.added.push(item);
    }
  }
  return preview;
}

function importPreviewRow({ entry, categoryName }) {
  const row = document.createElement("li");
  const title = document.createElement("strong");
  const details = document.createElement("p");
  const range = entry.endTime ? `${entry.startTime}–${entry.endTime}` : entry.startTime;
  const when = range ?? (entry.date && entry.type !== "task" ? "Весь день" : null);
  title.textContent = entry.title;
  details.textContent = [types[entry.type], displayDate(entry.date) || "Без даты", when, categoryName, repeatLabels[entry.repeat]]
    .filter(Boolean).join(" · ");
  row.append(title, details);
  if (entry.note) {
    const note = document.createElement("p");
    note.className = "import-note";
    note.textContent = entry.note;
    row.append(note);
  }
  return row;
}

function resetImportPreview() {
  importPreview = null;
  element("import-preview").hidden = true;
  element("check-import").hidden = false;
  element("apply-import").disabled = true;
  element("apply-import").hidden = true;
  const errors = element("import-errors");
  errors.hidden = true;
  errors.replaceChildren();
  importText.setAttribute("aria-invalid", "false");
  showMessage(element("import-save-error"), "");
}

function showImportPreview({ added, duplicates, categories }) {
  const empty = added.length ? "" : " Добавлять нечего.";
  element("import-count").textContent = `К добавлению — ${added.length}. Дубликатов — ${duplicates.length}.${empty}`;
  showMessage(element("import-categories"), categories.length ? `Новые категории — ${categories.map(({ name }) => name).join(", ")}.` : "");
  element("import-new").hidden = !added.length;
  element("import-duplicates").hidden = !duplicates.length;
  element("import-new-list").replaceChildren(...added.map(importPreviewRow));
  element("import-duplicate-list").replaceChildren(...duplicates.map(importPreviewRow));
  element("check-import").hidden = true;
  element("apply-import").disabled = !added.length;
  element("apply-import").hidden = !added.length;
  element("import-preview").hidden = false;
  element("import-count").focus();
}

function closeImport() {
  if (!saving) importDialog.close();
}

element("open-import").addEventListener("click", () => {
  if (saving) return;
  closeBackupMenu();
  importText.value = "";
  element("import-example").value = importRequest();
  element("import-help").open = false;
  showMessage(element("import-copy-status"), "");
  resetImportPreview();
  importDialog.showModal();
});
element("copy-import-example").addEventListener("click", async () => {
  const sample = element("import-example");
  const status = element("import-copy-status");
  try {
    await navigator.clipboard.writeText(sample.value);
    showMessage(status, "Запрос скопирован.");
  } catch {
    sample.focus();
    sample.select();
    showMessage(status, "Запрос выделен. Скопируйте его с клавиатуры или из меню браузера.");
  }
});
element("close-import").addEventListener("click", closeImport);
importDialog.addEventListener("cancel", (event) => {
  if (saving) event.preventDefault();
});
importText.addEventListener("input", resetImportPreview);
element("import-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (saving) return;
  resetImportPreview();
  const parsed = parseImport(importText.value);
  if (parsed.errors.length) {
    const errors = element("import-errors");
    errors.replaceChildren(...parsed.errors.map((message) => {
      const line = document.createElement("li");
      line.textContent = message;
      return line;
    }));
    errors.hidden = false;
    importText.setAttribute("aria-invalid", "true");
    importText.focus();
    return;
  }
  importPreview = prepareImport(parsed.records);
  showImportPreview(importPreview);
});
element("apply-import").addEventListener("click", async () => {
  if (!importPreview?.added.length || saving) return;
  const { added, duplicates, categories } = importPreview;
  const next = {
    ...state,
    categories: [...state.categories, ...categories],
    entries: [...state.entries, ...added.map(({ entry }) => entry)],
  };
  const message = `Добавлено ${added.length}, пропущено ${duplicates.length}.`;
  if (await saveState(next, element("import-save-error"), message)) {
    renderCategoryFilter();
    closeImport();
  }
});

function closeBackupMenu() {
  backupMenu.open = false;
  element("backup-summary").focus();
}

function downloadBackup() {
  if (!state || saving) return;
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `planner-backup-${localToday()}.json`;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function resetRestore() {
  restorePreview = null;
  restoreRevision++;
  element("restore-preview").hidden = true;
  element("confirm-restore").disabled = true;
  element("confirm-restore").hidden = true;
  restoreFile.setAttribute("aria-invalid", "false");
  showMessage(element("restore-error"), "");
  showMessage(element("restore-save-error"), "");
}

function closeRestore() {
  if (saving) return;
  resetRestore();
  restoreDialog.close();
}

function showRestorePreview(file, data) {
  restorePreview = data;
  element("restore-filename").textContent = file.name;
  element("restore-count").textContent = `Записей — ${data.entries.length}. Категорий — ${data.categories.length}.`;
  element("download-before-restore").hidden = !state || savedDocument === null;
  element("restore-preview").hidden = false;
  element("confirm-restore").disabled = false;
  element("confirm-restore").hidden = false;
  element("restore-count").focus();
}

document.addEventListener("click", (event) => {
  if (backupMenu.open && !backupMenu.contains(event.target)) backupMenu.open = false;
});
backupMenu.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && backupMenu.open) {
    event.preventDefault();
    closeBackupMenu();
  }
});
element("download-backup").addEventListener("click", () => {
  closeBackupMenu();
  downloadBackup();
});
element("download-before-restore").addEventListener("click", downloadBackup);
element("restore-backup").addEventListener("click", () => {
  if (saving) return;
  closeBackupMenu();
  restoreFile.value = "";
  resetRestore();
  restoreDialog.showModal();
});
element("cancel-restore").addEventListener("click", closeRestore);
restoreDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeRestore();
});
restoreFile.addEventListener("change", async () => {
  resetRestore();
  const [file] = restoreFile.files;
  if (!file) return;
  const revision = restoreRevision;
  let result;
  try {
    result = decodeBackup(await file.text());
  } catch {
    result = { error: "Не удалось прочитать файл. Выберите его снова или попробуйте другую копию." };
  }
  if (!restoreDialog.open || revision !== restoreRevision) return;
  if (result.error) {
    restoreFile.setAttribute("aria-invalid", "true");
    showMessage(element("restore-error"), result.error);
  } else {
    showRestorePreview(file, result.data);
  }
});
element("restore-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!restorePreview || saving) return;
  if (await saveState(restorePreview, element("restore-save-error"), "Резервная копия восстановлена.", { restore: true })) closeRestore();
});

element("add").addEventListener("click", () => openEditor(null));
element("show-calendar").addEventListener("click", () => { closeBackupMenu(); showScreen("calendar"); });
element("show-list").addEventListener("click", () => { closeBackupMenu(); showScreen("list"); });
element("calendar-detail").addEventListener("click", () => {
  setCalendarMode("day", selectedDate, !calendarView.classList.contains("show-calendar-details"));
});
element("calendar-week").addEventListener("click", () => setCalendarMode("week"));
element("calendar-month").addEventListener("click", () => setCalendarMode("month"));
element("previous-week").addEventListener("click", (event) => moveCalendar(-1, event.currentTarget));
element("next-week").addEventListener("click", (event) => moveCalendar(1, event.currentTarget));
element("today").addEventListener("click", () => setCalendarMode("day", localToday()));
categoryFilter.addEventListener("change", renderScreen);
element("pick-date").addEventListener("click", () => {
  const date = normalizeDate(form.elements.date.value);
  const selected = validDate(date) ? date : localToday();
  pickerMonth = monthStart(selected);
  renderDatePicker();
  datePicker.showModal();
  const day = element(`pick-${selected}`);
  (day.disabled ? element("picker-today") : day).focus();
});
element("picker-prev").addEventListener("click", (event) => changePickerMonth(-1, event.currentTarget));
element("picker-next").addEventListener("click", (event) => changePickerMonth(1, event.currentTarget));
element("picker-today").addEventListener("click", () => chooseDate(localToday()));
element("picker-close").addEventListener("click", () => datePicker.close());
element("cancel-move").addEventListener("click", () => {
  if (!saving) moveDialog.close();
});
moveDialog.addEventListener("cancel", (event) => {
  if (saving) event.preventDefault();
});
moveDate.addEventListener("input", updateMoveTimeLimit);
moveForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving) return;
  const id = movingEntryId;
  const hasTime = !element("move-time-field").hidden;
  if (hasTime && moveTime.validity.badInput) {
    showMessage(element("move-error"), "Проверьте время начала.");
    moveTime.setAttribute("aria-invalid", "true");
    moveTime.focus();
    return;
  }
  const time = hasTime ? moveTime.value || null : undefined;
  if (await moveEntry(id, moveDate.value, element("move-error"), time)) {
    moveDialog.close();
    (element(`entry-${id}`) || element("add")).focus();
  } else {
    const focused = hasTime && time && moveDate.value === localToday() ? moveTime : moveDate;
    focused.setAttribute("aria-invalid", "true");
    focused.focus();
  }
});
element("manage-categories").addEventListener("click", () => {
  closeBackupMenu();
  renderCategoryManager();
  editCategory();
  categoryManager.showModal();
});
element("close-categories").addEventListener("click", () => {
  if (!saving) categoryManager.close();
});
element("cancel-rename").addEventListener("click", () => {
  editCategory();
  element("category-name").focus();
});
categoryManager.addEventListener("cancel", (event) => {
  if (saving) event.preventDefault();
});
categoryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving) return;
  const input = element("category-name");
  const name = input.value.trim();
  const currentCategories = availableCategories();
  const duplicate = currentCategories.some((category) => category.id !== renamedCategoryId &&
    categoryKey(category.name) === categoryKey(name));
  if (!validCategoryName(name) || duplicate) {
    input.setAttribute("aria-invalid", "true");
    showMessage(element("category-error"), duplicate || categoryKey(name) === categoryKey("Без категории")
      ? "Это название уже используется. Введите другое."
      : "Введите название длиной от 1 до 40 символов.");
    input.focus();
    return;
  }
  const categories = renamedCategoryId
    ? currentCategories.map((category) => category.id === renamedCategoryId ? { ...category, name } : category)
    : [...currentCategories, { id: newId(), name }];
  const message = renamedCategoryId ? "Категория переименована." : "Категория создана.";
  if (await saveState({ ...state, categories }, element("category-error"), message)) {
    renderCategoryFilter();
    renderCategoryManager();
    editCategory();
    categoryManager.close();
  }
});
element("cancel").addEventListener("click", cancelEdit);
element("move-record").addEventListener("click", () => {
  if (!editedEntry || editedEntry.repeat !== "none" || saving) return;
  const entry = editedEntry;
  const move = () => {
    closeEditor();
    openMoveDialog(entry);
  };
  if (hasDraft()) askConfirmation("Перенести запись?", "Введённые изменения пропадут.", "Перенести", move);
  else move();
});
element("cancel-record").addEventListener("click", () => {
  if (!editedEntry || editedEntry.repeat !== "none" || saving) return;
  const entry = { ...editedEntry, cancelled: !editedEntry.cancelled };
  const label = entry.cancelled ? "Отменить запись" : "Вернуть запись";
  const info = entry.cancelled ? "Запись останется в календаре с пометкой «Отменено»." : "Пометка «Отменено» будет снята.";
  const detail = hasDraft() ? `${info} Введённые изменения пропадут.` : info;
  askConfirmation(`${label}?`, detail, label, async () => {
    const entries = replaceEntry(entry);
    const message = entry.cancelled ? "Запись отменена." : "Запись снова активна.";
    if (await saveState({ ...state, entries }, element("save-error"), message)) closeEditor();
  });
});
editor.addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelEdit();
});
element("confirm").addEventListener("click", () => {
  confirmation.close();
  confirmAction();
});
element("remove").addEventListener("click", () => {
  if (!editedEntry || saving) return;
  const entry = editedEntry;
  const series = entry.repeat !== "none";
  askConfirmation(series ? "Удалить серию?" : "Удалить запись?", entry.title, series ? "Удалить серию" : "Удалить", async () => {
    const entries = state.entries.filter(({ id }) => id !== entry.id);
    const message = series ? "Серия удалена." : "Запись удалена.";
    if (await saveState({ ...state, entries }, element("save-error"), message)) closeEditor("add");
  });
});
form.addEventListener("input", (event) => {
  if (event.target.name === "type" && event.target.value === "task") form.elements.startTime.value = "";
  if (event.target.name === "type" || event.target.name === "date") updateTimeFields();
  if (event.target.name === "repeat") updateRepeatFields();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving) return;
  const [type, title, categoryId, date, startTime, endTime, note, repeat] = formValues();
  const entry = {
    id: editedEntry?.id ?? newId(),
    type,
    title: title.trim(),
    categoryId: categoryId || null,
    date: normalizeDate(date) || null,
    startTime: startTime || null,
    endTime: endTime || null,
    note,
    repeat,
    completed: repeat === "none" && type === "task" && Boolean(editedEntry?.completed),
    completedDates: [],
    cancelled: repeat === "none" && Boolean(editedEntry?.cancelled),
  };
  const errors = entryErrors(entry);
  const keepsAnchor = editedEntry && repeat !== "none" && editedEntry.repeat !== "none" && entry.date === editedEntry.date;
  const keepsSchedule = editedEntry?.type === "task" && entry.date === editedEntry.date &&
    entry.startTime === editedEntry.startTime && repeat === editedEntry.repeat;
  if (!errors.date && !errors.startTime && entry.type === "task" && entry.date && !keepsSchedule) {
    const now = new Date();
    const today = localToday(now);
    // For an ongoing series, check today's occurrence if the rule includes it.
    const day = keepsAnchor && entry.date < today ? datesInRange(entry, today, today)[0] : entry.date;
    if (day && !taskCanStart(day, entry.startTime, now)) {
      errors[day === today ? "startTime" : "date"] = PAST_TASK_ERROR;
    }
  }
  for (const name of ["startTime", "endTime"]) {
    if (form.elements[name].validity.badInput) errors[name] = `Проверьте время ${fieldLabels[name]}.`;
  }
  setFieldErrors(errors);
  const firstError = Object.keys(errors)[0];
  if (firstError) {
    form.elements[firstError].focus();
    return;
  }
  const sameSeries = keepsAnchor && editedEntry.type === type && editedEntry.repeat === repeat;
  if (sameSeries) entry.completedDates = editedEntry.completedDates;
  const save = async () => {
    const entries = editedEntry ? replaceEntry(entry) : [...state.entries, entry];
    const message = repeat === "none" ? "Запись сохранена." : "Серия сохранена.";
    if (await saveState({ ...state, entries }, element("save-error"), message)) {
      closeEditor(repeat === "none" ? `entry-${entry.id}` : returnFocus);
    }
  };
  const resetsCompletion = (editedEntry?.completed && repeat !== "none") || (editedEntry?.completedDates.length && !sameSeries);
  const resetsCancellation = editedEntry?.cancelled && repeat !== "none";
  if (resetsCompletion || resetsCancellation) {
    const detail = resetsCompletion ? "Прежние отметки выполнения будут сброшены." : "Новая серия будет активной.";
    askConfirmation("Сохранить изменения?", detail, "Сохранить", save);
  } else {
    await save();
  }
});

readStorage();
