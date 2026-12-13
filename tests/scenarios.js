const key = "personal-planner-v1";
const frame = document.querySelector("iframe");
let view;
let navigation = 0;
const results = [];

function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}. Ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(actual)}`);
}

async function openPage(target = frame, screen = "list") {
  await new Promise((resolve) => {
    target.addEventListener("load", resolve, { once: true });
    target.src = `/?visit=${++navigation}`;
  });
  view = target.contentWindow;
  if (screen === "list" && !byId("workspace-toolbar").hidden) click("show-list");
}

function byId(id) {
  return view.document.getElementById(id);
}

function click(id) {
  const button = byId(id);
  equal(button.disabled || button.hidden, false, `${id} доступна`);
  button.click();
}

function fill(id, value) {
  const input = byId(id);
  equal(input.disabled, false, `${id} доступно`);
  input.value = value;
  input.dispatchEvent(new view.Event("input", { bubbles: true }));
}

function select(id, text) {
  const control = byId(id);
  const option = [...control.options].find((item) => item.text === text);
  if (!option) throw new Error(`В поле ${id} нет варианта «${text}»`);
  control.value = option.value;
  control.dispatchEvent(new view.Event("change", { bubbles: true }));
}

function dateAround(offset = 0) {
  const now = new Date();
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  return date.toISOString().slice(0, 10);
}

function formatted(date) {
  return date.split("-").reverse().join(".");
}

function stored() {
  return JSON.parse(localStorage.getItem(key));
}

function listed() {
  return [...byId("entries").querySelectorAll(".entry-title")].map((button) => button.textContent);
}

function titles(container) {
  return [...container.querySelectorAll(".entry-title")].map((button) => button.textContent).join(" | ");
}

function calendarColumn(date) {
  return view.document.querySelector(`[data-date="${date}"]`);
}

function section(name) {
  return view.document.querySelector(`[data-section="${name}"]`);
}

function selectedDay() {
  return view.document.querySelector('.week-day[aria-pressed="true"]').id.slice(4);
}

function visibleError(id) {
  equal(byId(id).hidden, false, `Видна ошибка ${id}`);
}

async function until(predicate, message) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(message);
}

async function save() {
  click("save");
  await until(() => !byId("editor").open, "Форма не закрылась после сохранения");
}

async function addEntry(title, { type = "task", date = "", start = "", category = "", repeat = "none" } = {}) {
  click("add");
  fill("type", type);
  fill("title", title);
  if (category) select("entry-category", category);
  fill("date", date);
  fill("repeat", repeat);
  if (start) fill("start-time", start);
  await save();
  return stored().entries.at(-1);
}

function openEntry(entry = stored().entries[0]) {
  click(`entry-${entry.id}`);
}

async function scenario(name, run) {
  try {
    localStorage.removeItem(key);
    await openPage();
    await run();
    results.push({ name });
  } catch (error) {
    results.push({ name, error: error.message });
  }
}

await scenario("Создание, открытие, правка и повторное открытие задачи", async () => {
  equal(listed().length, 0, "Первый запуск с пустым списком");
  click("add");
  equal(byId("type").value, "task", "Тип по умолчанию");
  equal(byId("date").value, "", "Новая запись из списка без даты");
  fill("title", "  Проверить макет  ");
  const note = "Строка 1\n<b>Строка 2</b>";
  fill("note", note);
  await save();
  equal(listed()[0], "Проверить макет", "Заголовок появился в списке без краевых пробелов");
  equal(stored().format, "personal-planner-backup", "Формат сохранённого документа");
  equal(stored().version, 1, "Версия документа");
  const original = stored().entries[0];
  equal(original.date, null, "Дата хранится пустой");
  equal(original.categoryId, null, "Новая запись без категории");
  await openPage();
  openEntry(original);
  equal(byId("note").value, note, "Заметка открывается обычным текстом");
  fill("title", "Уточнить макет");
  const date = dateAround(1);
  fill("date", formatted(date));
  await save();
  await openPage();
  equal(listed()[0], "Уточнить макет", "Правка осталась после открытия страницы");
  equal(stored().entries[0].date, date, "Дата сохраняется без часового пояса");
  openEntry(original);
  equal(byId("date").value, formatted(date), "Дата показана по-русски");
});

await scenario("Выполнение задачи, возврат и смена типа записи", async () => {
  click("add");
  fill("title", "Пример задачи");
  await save();
  const { id } = stored().entries[0];
  click(`action-${id}`);
  await until(() => stored().entries[0].completed, "Задача не отмечена выполненной");
  await openPage();
  equal(stored().entries[0].completed, true, "Отметка сохранилась после открытия");
  click(`action-${id}`);
  await until(() => !stored().entries[0].completed, "Задача не возвращена в открытые");
  click(`action-${id}`);
  await until(() => stored().entries[0].completed, "Повторная отметка не сохранилась");
  openEntry();
  fill("type", "meeting");
  await save();
  equal(stored().entries[0].completed, false, "При смене типа отметка сброшена");
  equal(byId(`action-${id}`), null, "У встречи нет действия выполнения");
  openEntry();
  fill("type", "task");
  await save();
  equal(stored().entries[0].completed, false, "Встреча становится открытой задачей");
});

await scenario("Обязательное название, ограничения длины и проверка даты", async () => {
  click("add");
  fill("title", "   ");
  click("save");
  visibleError("title-error");
  fill("title", "я".repeat(121));
  fill("note", "я".repeat(2001));
  fill("date", "29.02.2027");
  click("save");
  visibleError("title-error");
  visibleError("note-error");
  visibleError("date-error");
  equal(byId("date").value, "29.02.2027", "Неверная дата осталась в форме");
  equal(stored(), null, "Ошибочная форма не записана");
  fill("title", "я".repeat(120));
  fill("note", "я".repeat(2000));
  fill("date", "01.01.0000");
  click("save");
  visibleError("date-error");
  fill("type", "meeting");
  fill("date", "01.01.0001");
  await save();
  equal(stored().entries[0].date, "0001-01-01", "Минимальный допустимый год сохранён");
  const latest = await addEntry("Дальний срок", { date: "31.12.9999" });
  equal(latest.date, "9999-12-31", "Максимальный допустимый год сохранён");
});

await scenario("Встреча и мероприятие, проверка и очистка времени", async () => {
  click("add");
  fill("type", "meeting");
  fill("title", "Пробная встреча");
  equal(byId("times").hidden, true, "Без даты время недоступно");
  fill("date", dateAround(2));
  fill("end-time", "10:15");
  click("save");
  visibleError("end-time-error");
  fill("start-time", "10:30");
  click("save");
  visibleError("end-time-error");
  fill("end-time", "10:30");
  click("save");
  visibleError("end-time-error");
  fill("end-time", "11:00");
  await save();
  openEntry();
  equal(byId("start-time").value, "10:30", "Начало сохранилось");
  equal(byId("end-time").value, "11:00", "Окончание сохранилось");
  fill("type", "task");
  equal(byId("end-time-field").hidden, true, "У задачи есть только время начала");
  fill("type", "meeting");
  equal(byId("start-time").value, "", "Смена типа очистила начало");
  equal(byId("end-time").value, "", "Смена типа очистила окончание");
  await save();
  equal(stored().entries[0].startTime, null, "Встреча с датой может быть без времени");
  click("add");
  fill("type", "event");
  fill("title", "Пробное занятие");
  fill("date", dateAround(3));
  fill("start-time", "09:00");
  await save();
  const event = stored().entries[1];
  equal(event.type, "event", "Мероприятие сохранено");
  equal(event.endTime, null, "Окончание необязательно");
  openEntry(event);
  fill("end-time", "10:00");
  fill("date", "");
  equal(byId("times").hidden, true, "После очистки даты время недоступно");
  equal(byId("start-time").value, "", "Очистка даты сбросила начало");
  equal(byId("end-time").value, "", "Очистка даты сбросила окончание");
  await save();
  equal(stored().entries[1].date, null, "Мероприятие может остаться без даты");
  equal(stored().entries[1].startTime, null, "Время без даты не осталось в хранилище");
});

await scenario("Отмена правок, отмена удаления и подтверждение удаления", async () => {
  click("add");
  fill("title", "Пробная запись");
  await save();
  openEntry();
  fill("title", "Черновик");
  click("cancel");
  equal(byId("confirmation").open, true, "Закрытие изменённой формы требует подтверждения");
  click("keep");
  equal(byId("title").value, "Черновик", "Отмена выхода вернула в форму");
  click("cancel");
  click("confirm");
  equal(byId("editor").open, false, "Изменённая форма закрыта");
  equal(stored().entries[0].title, "Пробная запись", "Отменённая правка не сохранилась");
  openEntry();
  click("remove");
  equal(byId("confirmation").open, true, "Удаление требует подтверждения");
  click("keep");
  equal(stored().entries.length, 1, "Отмена удаления оставила запись");
  click("remove");
  click("confirm");
  await until(() => !byId("editor").open, "Удаление не завершилось");
  await openPage();
  equal(listed().length, 0, "Удалённая запись не появилась снова");
});

await scenario("Отказ записи сохраняет старые данные и черновик", async () => {
  click("add");
  fill("title", "Исходная запись");
  await save();
  const before = localStorage.getItem(key);
  const prototype = view.Storage.prototype;
  const originalSet = prototype.setItem;
  prototype.setItem = () => { throw new view.DOMException("Тестовый отказ", "QuotaExceededError"); };
  try {
    openEntry();
    fill("title", "Введённый черновик");
    click("save");
    await until(() => !byId("save-error").hidden, "Отказ записи не показан в форме");
    equal(byId("editor").open, true, "После отказа форма открыта");
    equal(byId("title").value, "Введённый черновик", "Введённый текст остался в форме");
    equal(localStorage.getItem(key), before, "Хранилище не изменилось");
    equal(listed()[0], "Исходная запись", "Список не изменился");
  } finally {
    prototype.setItem = originalSet;
  }
  await save();
  equal(listed()[0], "Введённый черновик", "Повторное сохранение применило правку");
});

await scenario("Повреждённые или неподдерживаемые данные не перезаписываются", async () => {
  for (const damaged of ["{неполный JSON", JSON.stringify({
    format: "personal-planner-backup", version: 1, categories: [], entries: [null],
  }), JSON.stringify({ format: "personal-planner-backup", version: 2, categories: [], entries: [] })]) {
    localStorage.setItem(key, damaged);
    await openPage();
    visibleError("storage-error");
    equal(byId("add").disabled, true, "Добавление заблокировано для защиты данных");
    byId("add").click();
    equal(byId("editor").open, false, "Форма добавления не открылась");
    equal(localStorage.getItem(key), damaged, "Исходное значение осталось в хранилище");
  }
});

await scenario("Открытая форма не перезаписывает изменения с другой страницы", async () => {
  click("add");
  fill("title", "Черновик на первой странице");
  const other = document.createElement("iframe");
  document.body.append(other);
  await openPage(other);
  click("add");
  fill("title", "Сохранено на другой странице");
  await save();
  view = frame.contentWindow;
  click("save");
  await until(() => !byId("save-error").hidden, "Конфликт сохранения не показан");
  equal(byId("title").value, "Черновик на первой странице", "Черновик остался в форме");
  equal(stored().entries[0].title, "Сохранено на другой странице", "Чужое сохранение не потеряно");
  equal(stored().entries.length, 1, "Устаревший черновик не записан");
});

await scenario("Текущая неделя с понедельника, смена недель и дата в форме", async () => {
  await openPage(frame, "calendar");
  const mondayOffset = -((new Date(dateAround() + "T00:00:00Z").getUTCDay() + 6) % 7);
  const monday = dateAround(mondayOffset);
  const dates = [...view.document.querySelectorAll(".week-day")].map((button) => button.id.slice(4));
  equal(dates.length, 7, "В календаре семь дней");
  equal(dates[0], monday, "Неделя начинается в понедельник");
  equal(selectedDay(), dateAround(), "При открытии выбран сегодняшний день");
  click(`day-${monday}`);
  click("next-week");
  const nextMonday = dateAround(mondayOffset + 7);
  equal(selectedDay(), nextMonday, "При переходе на неделю сохраняется день недели");
  click("add");
  equal(byId("date").value, formatted(nextMonday), "Форма получила выбранную в календаре дату");
  click("cancel");
  click("previous-week");
  equal(selectedDay(), monday, "Переход назад возвращает понедельник текущей недели");
  click("today");
  equal(selectedDay(), dateAround(), "Кнопка «Сегодня» возвращает текущий день");
  click("show-list");
  click("add");
  equal(byId("date").value, "", "Форма из списка открывается без даты");
});

await scenario("Категория «Дети» и общий фильтр календаря и списка", async () => {
  const child = await addEntry("Пробная тренировка", { type: "event", date: dateAround(), start: "16:00", category: "Дети" });
  const ordinary = await addEntry("Личное дело", { date: dateAround() });
  await addEntry("Подготовить согласие", { category: "Дети" });
  const childrenId = stored().categories.find(({ name }) => name === "Дети").id;
  equal(child.categoryId, childrenId, "Детское дело сохранено с выбранной категорией");
  equal(ordinary.categoryId, null, "Обычная запись осталась без категории");
  click("show-calendar");
  equal(titles(calendarColumn(dateAround())), "Личное дело | Пробная тренировка", "Обе записи видны в общем календаре");
  select("category-filter", "Дети");
  equal(titles(calendarColumn(dateAround())), "Пробная тренировка", "Календарь показывает только детские дела");
  openEntry(child);
  equal(byId("entry-category").value, childrenId, "Запись открывается из календаря с сохранённой категорией");
  click("cancel");
  click("show-list");
  equal(listed().join(" | "), "Пробная тренировка | Подготовить согласие", "Фильтр сохранился в списке, где видны и дела без даты");
  select("category-filter", "Без категории");
  equal(listed().join(" | "), "Личное дело", "Можно показать записи без категории");
  await openPage(frame, "calendar");
  equal(byId("category-filter").value, "", "После повторного открытия выбран общий календарь");
  select("category-filter", "Дети");
  equal(titles(calendarColumn(dateAround())), "Пробная тренировка", "После повторного открытия категория и связь с записью сохранены");
});

await scenario("Создание и переименование категорий с сохранением связей", async () => {
  const legacy = {
    id: "legacy-task", type: "task", title: "Старая пробная задача", categoryId: null,
    date: null, startTime: null, endTime: null, note: "", repeat: "none", completed: false, completedDates: [],
  };
  const oldDocument = JSON.stringify({ format: "personal-planner-backup", version: 1, categories: [], entries: [legacy] });
  localStorage.setItem(key, oldDocument);
  await openPage();
  equal(localStorage.getItem(key), oldDocument, "Открытие старых данных не перезаписало их");
  equal(listed()[0], legacy.title, "Запись первого шага осталась в списке");

  click("manage-categories");
  for (const invalid of [" дЕтИ ", "Без категории", "я".repeat(41), "   "]) {
    fill("category-name", invalid);
    click("save-category");
    visibleError("category-error");
    equal(localStorage.getItem(key), oldDocument, "Неверная категория не записалась");
  }
  fill("category-name", "  Кружки  ");
  click("save-category");
  await until(() => !byId("category-manager").open, "Создание категории не завершилось");
  const category = stored().categories.find(({ name }) => name === "Кружки");
  const record = await addEntry("Занятие", { type: "event", date: dateAround(), category: "Кружки" });
  equal(record.categoryId, category.id, "Новая категория доступна в форме записи");
  select("category-filter", "Кружки");

  click("manage-categories");
  const rename = [...byId("category-list").children].find((row) => row.firstElementChild.textContent === category.name);
  rename.querySelector("button").click();
  fill("category-name", "Секции");
  click("save-category");
  await until(() => !byId("category-manager").open, "Переименование категории не завершилось");
  equal(stored().entries.find(({ id }) => id === record.id).categoryId, category.id, "Переименование не разорвало связь с записью");
  equal(byId("category-filter").selectedOptions[0].text, "Секции", "Выбранный фильтр получил новое имя");
  equal(listed().join(" | "), "Занятие", "После переименования запись по-прежнему найдена фильтром");
  click("show-calendar");
  equal(calendarColumn(dateAround()).textContent.includes("Секции"), true, "Календарь показывает новое имя категории");
});

await scenario("Разделы списка и порядок записей по дате, времени и названию", async () => {
  const overdue = await addEntry("Просроченная задача");
  const document = stored();
  document.entries[0].date = dateAround(-1);
  localStorage.setItem(key, JSON.stringify(document));
  await openPage();
  await addEntry("Архивная встреча", { type: "meeting", date: dateAround(-1) });
  await addEntry("Мероприятие в конце дня", { type: "event", date: dateAround(), start: "20:00" });
  await addEntry("Встреча утром", { type: "meeting", date: dateAround(), start: "09:00" });
  await addEntry("Б — весь день", { type: "event", date: dateAround() });
  const allDay = await addEntry("А — весь день", { type: "meeting", date: dateAround() });
  const completed = await addEntry("Завершённая задача", { date: dateAround() });
  const undated = await addEntry("Задача без даты");
  await addEntry("Встреча без даты", { type: "meeting" });
  await addEntry("Поздняя задача", { date: dateAround(3) });
  await addEntry("Ближайшая задача", { date: dateAround(1) });
  for (const entry of [completed, undated]) {
    click(`action-${entry.id}`);
    await until(() => stored().entries.find(({ id }) => id === entry.id).completed, "Задача не отмечена выполненной");
  }
  equal([...byId("entries").children].map((group) => group.dataset.section).join(","), "overdue,today,upcoming,undated,completed", "Разделы списка идут по порядку");
  equal(titles(section("overdue")), overdue.title, "Из прошлых записей в списке только открытая задача");
  equal(titles(section("today")), "А — весь день | Б — весь день | Встреча утром | Мероприятие в конце дня", "Сначала записи без времени по названию, затем по времени");
  equal(titles(section("upcoming")), "Ближайшая задача | Поздняя задача", "Будущие даты идут от ближайшей");
  equal(titles(section("undated")), "Встреча без даты", "Встреча без даты в соответствующем разделе");
  equal(titles(section("completed")), "Завершённая задача | Задача без даты", "Выполненные записи только в своём разделе, без даты в конце");
  click("show-calendar");
  const todayRows = calendarColumn(dateAround());
  equal(titles(todayRows), "А — весь день | Б — весь день | Завершённая задача | Встреча утром | Мероприятие в конце дня", "Календарь показывает выполненную задачу и сортирует записи по правилам дня");
  equal(byId(`entry-${allDay.id}`).parentElement.querySelector(".entry-details").textContent.includes("Весь день"), true, "Встреча с датой и без времени показана на весь день");
  if (!calendarColumn(dateAround(-1))) click("previous-week");
  equal(titles(calendarColumn(dateAround(-1))), "Архивная встреча | Просроченная задача", "Прошлая встреча доступна в календаре");
});

await scenario("На широком экране видна неделя, на узком можно открыть подробный день", async () => {
  frame.width = "840";
  frame.height = "900";
  try {
    await openPage(frame, "calendar");
    equal(view.innerWidth, 840, "Ширина проверяемой страницы");
    const visibleDays = () => [...byId("week-columns").querySelectorAll(".day-column")]
      .filter((column) => view.getComputedStyle(column).display !== "none");
    equal(visibleDays().length, 7, "На широком экране все дни доступны");
    click("next-week");
    const first = byId("week-days").firstElementChild.id.slice(4);
    click(`day-${first}`);
    await addEntry("Запись на понедельник", { date: first, category: "Дети" });
    frame.width = "320";
    await until(() => view.innerWidth === 320, "Ширина страницы не изменилась");
    equal(byId("calendar-detail").getAttribute("aria-expanded"), "false", "На узком экране сначала открыт обзор");
    click("calendar-detail");
    equal(visibleDays().length, 1, "На узком экране доступен только один день");
    equal(titles(visibleDays()[0]), "Запись на понедельник", "Видна запись выбранного дня");
    const next = byId("week-days").children[1].id;
    click("next-week");
    equal(visibleDays()[0].dataset.date, next.slice(4), "Стрелка меняет день в подробном виде");
    select("category-filter", "Дети");
    equal(view.document.documentElement.scrollWidth, view.document.documentElement.clientWidth, "Страница не прокручивается по горизонтали");
    click("calendar-week");
    equal(byId(next).getBoundingClientRect().width >= 44, true, "День можно удобно выбрать из недельного календаря");
  } finally {
    frame.width = "900";
    frame.height = "600";
  }
});

await scenario("Обзор показывает выбранный день и позволяет открыть запись в подробной сетке", async () => {
  const first = "2027-02-01";
  const second = "2027-02-02";
  setTestDate(first, 7);
  const meeting = await addEntry("Пробная встреча утром", { type: "meeting", date: first, start: "08:00" });
  await addEntry("Пробное раннее событие", { type: "event", date: first, start: "07:59" });
  await addEntry("Пробное событие на весь день", { type: "event", date: first });
  await addEntry("Пробная встреча завтра", { type: "meeting", date: second, start: "22:59" });
  frame.width = "390";
  try {
    await until(() => view.innerWidth === 390, "Ширина страницы не изменилась");
    click("show-calendar");
    click("today");
    click("calendar-week");
    const overview = byId("day-overview");
    const isShown = (id) => view.getComputedStyle(byId(id)).display !== "none";
    equal(isShown("week-overview"), true, "Календарь на телефоне открывает обзор недели");
    equal(isShown("week-columns"), false, "Подробная сетка закрыта до нажатия кнопки");
    click(`day-${first}`);
    equal(isShown("day-overview"), true, "Нажатие на дату открывает обзор дня");
    equal(overview.querySelector(".overview-entries li").textContent.includes(meeting.title), true, "Время 08:00 входит в обзор");
    equal(overview.querySelectorAll(".overview-entries li").length, 1, "В обзоре только записи выбранного дня и времени");
    click("next-week");
    equal(overview.querySelector(".overview-entries li").textContent.includes("22:59"), true, "Показан вечер выбранного дня");
    click("previous-week");
    click("calendar-detail");
    equal(isShown("day-overview"), false, "При открытии подробностей обзор скрыт");
    equal(isShown("week-columns"), true, "Открылась полная сетка");
    equal(Boolean(byId(`slot-${first}-0`) && byId(`slot-${first}-23`)), true, "Подробная сетка содержит полный день");
    openEntry(meeting);
    equal(byId("title").value, meeting.title, "Из подробной сетки открывается карточка");
    click("cancel");
    click("calendar-detail");
    equal(isShown("day-overview"), true, "Можно вернуться к обзору");
    equal(selectedDay(), first, "Переключение режима сохраняет выбранный день");
    click("calendar-week");
    equal(isShown("week-overview"), true, "Можно вернуться к обзору недели");
  } finally {
    frame.width = "900";
  }
});

await scenario("В мобильной неделе запись открывается с её времени и своего дня", async () => {
  const monday = "2027-02-01";
  const tuesday = "2027-02-02";
  setTestDate(monday, 7);
  const task = await addEntry("Пробная задача в 10:30", { date: monday, start: "10:30", category: "Дети" });
  const series = await addEntry("Пробная ежедневная серия", { date: monday, start: "11:00", repeat: "daily" });
  click("add");
  fill("type", "meeting");
  fill("title", "Пробная встреча с 14:00 до 15:30");
  fill("date", formatted(tuesday));
  fill("start-time", "14:00");
  fill("end-time", "15:30");
  await save();
  const meeting = stored().entries.at(-1);
  const allDay = await addEntry("Пробная встреча на весь день", { type: "meeting", date: tuesday });
  await addEntry("Пробное событие на весь день", { type: "event", date: tuesday });
  const late = await addEntry("Пробное позднее событие", { type: "event", date: tuesday, start: "23:30" });
  frame.width = "320";
  try {
    await until(() => view.innerWidth === 320, "Ширина страницы не изменилась");
    click("show-calendar");
    click("today");
    click("calendar-week");
    const week = byId("week-overview");
    const taskMarker = byId(`week-entry-${task.id}`);
    const meetingMarker = byId(`week-entry-${meeting.id}`);
    equal(week.querySelectorAll(".week-track").length, 7, "В недельном обзоре показаны все семь дней");
    equal(taskMarker.parentElement.dataset.weekDate, monday, "Задача показана на своём дне");
    equal(meetingMarker.parentElement.dataset.weekDate, tuesday, "Встреча показана на другом дне одновременно");
    equal(Math.round(parseFloat(taskMarker.style.getPropertyValue("--event-top")) * 900 / 100), 150, "Задача стоит в 10:30");
    equal(Math.round(parseFloat(meetingMarker.style.getPropertyValue("--event-top")) * 900 / 100), 360, "Встреча начинается в 14:00");
    equal(meetingMarker.style.getPropertyValue("--event-height"), "10%", "Встреча занимает полтора часа из пятнадцати");
    click(taskMarker.id);
    equal(byId("title").value, task.title, "Нажатие на точку открывает нужную задачу");
    click("cancel");
    equal(view.document.activeElement.id, taskMarker.id, "После карточки фокус вернулся на точку");
    click(meetingMarker.id);
    equal(byId("title").value, meeting.title, "Нажатие на полоску открывает нужную встречу");
    click("cancel");
    click(occurrenceId(series, tuesday, "week-entry"));
    equal(byId("title").value, series.title, "Случай повтора открывает его серию");
    click("cancel");
    taskMarker.scrollIntoView({ block: "center" });
    const taskRect = taskMarker.getBoundingClientRect();
    const seriesMarker = byId(occurrenceId(series, monday, "week-entry"));
    const touch = { clientX: taskRect.left + taskRect.width / 2, clientY: seriesMarker.getBoundingClientRect().bottom + 4 };
    // Chrome can send the click to a nearby marker while the touch itself lands in the gap.
    seriesMarker.dispatchEvent(new view.PointerEvent("pointerup", { bubbles: true, pointerType: "touch", ...touch }));
    seriesMarker.dispatchEvent(new view.PointerEvent("click", { bubbles: true, pointerType: "touch", detail: 1 }));
    equal(byId("week-records").open, true, "Касание рядом с близкими отметками предлагает выбрать запись");
    byId("week-record-options").querySelector("button").click();
    equal(byId("title").value, task.title, "Список позволяет выбрать нужную задачу");
    click("cancel");
    click(`week-all-day-${tuesday}`);
    equal(byId("week-records").open, true, "Записи на весь день можно выбрать отдельно");
    const choices = [...byId("week-record-options").querySelectorAll("button")];
    equal(choices.length, 2, "В списке есть обе записи");
    choices[0].click();
    equal(byId("title").value, allDay.title, "Из списка открылась запись на весь день");
    click("cancel");
    click(`week-outside-${tuesday}`);
    equal(byId("title").value, late.title, "Запись за пределами обзора открывается отдельно");
    click("cancel");
    select("category-filter", "Дети");
    equal(week.querySelectorAll(".week-marker").length, 1, "На неделе осталась только выбранная категория");
    equal(week.querySelector(".week-marker").id, taskMarker.id, "Фильтр оставил нужную запись");
  } finally {
    frame.width = "900";
  }
});

await scenario("Виды календаря листают свой период и открывают записи выбранного дня", async () => {
  const today = "2028-02-28";
  const leapDay = "2028-02-29";
  setTestDate(today, 7);
  const meeting = await addEntry("Пробная встреча в високосный день", { type: "meeting", date: leapDay, start: "14:00", category: "Дети" });
  await addEntry("Повтор на каждый день", { date: today, start: "10:00", repeat: "daily" });
  frame.width = "320";
  try {
    await until(() => view.innerWidth === 320, "Ширина страницы не изменилась");
    click("show-calendar");
    click("today");
    equal(selectedDay(), today, "Сегодня открывает текущий день");
    click("next-week");
    equal(selectedDay(), leapDay, "В дневном виде стрелка листает день");
    click("calendar-month");
    const month = byId("month-overview");
    equal(month.hidden, false, "Появилась сетка месяца");
    equal(month.querySelectorAll(".month-day").length, 29, "Февраль високосного года содержит 29 дней");
    equal(byId(`month-day-${leapDay}`).querySelector(".month-count").textContent, "2", "Ближайший повтор и встреча учтены в месяце");
    select("category-filter", "Дети");
    equal(byId(`month-day-${leapDay}`).querySelector(".month-count").textContent, "1", "Месяц учитывает фильтр");
    click("next-week");
    equal(month.querySelectorAll(".month-day").length, 31, "В месячном виде стрелка листает месяц");
    equal(Boolean(byId("month-day-2028-03-01")), true, "Показан март");
    click("previous-week");
    click(`month-day-${leapDay}`);
    equal(selectedDay(), leapDay, "Дата из месяца открывает выбранный день");
    equal(month.hidden, true, "Месячный вид закрылся");
    click("calendar-detail");
    openEntry(meeting);
    equal(byId("title").value, meeting.title, "Из выбранного дня открывается запись");
    click("cancel");
    click("calendar-week");
    click("next-week");
    equal(selectedDay(), "2028-03-07", "В недельном виде стрелка листает семь дней");
    click("today");
    equal(selectedDay(), today, "Сегодня возвращает к текущей дате");
  } finally {
    frame.width = "900";
  }
});

await scenario("В дневном виде можно выполнить задачу, не открывая другие дни", async () => {
  const today = "2028-03-07";
  setTestDate(today, 7);
  const task = await addEntry("Пробная задача сегодня", { date: today, start: "10:30" });
  const tomorrow = await addEntry("Пробная задача в другом дне", { date: "2028-03-08", start: "11:30" });
  frame.width = "390";
  try {
    await until(() => view.innerWidth === 390, "Ширина страницы не изменилась");
    click("show-calendar");
    click("today");
    const displayed = (id) => view.getComputedStyle(byId(id)).display !== "none";
    equal(displayed("week-days"), false, "Дневной вид скрывает полоску недели");
    equal(displayed("week-overview"), false, "Дневной вид скрывает недельную сетку");
    equal(displayed("month-overview"), false, "Дневной вид скрывает месяц");
    equal(byId(`agenda-entry-${task.id}`).closest("li").textContent.includes("10:30"), true, "В расписании видно время задачи");
    equal(byId(`agenda-entry-${tomorrow.id}`), null, "В расписании нет завтрашней задачи");
    click(`agenda-action-${task.id}`);
    await until(() => byId("day-progress-bar").value === 1, "Счётчик выполнения не обновился");
    equal(byId("day-progress-bar").max, 1, "Счётчик учитывает только выбранный день");
    equal(savedEntry(task).completed, true, "Галочка сохранена");
    equal(savedEntry(tomorrow).completed, false, "Соседняя задача осталась открытой");
    click("calendar-detail");
    equal(byId("week-columns").querySelectorAll(".day-column").length, 1, "Подробная сетка показывает только один день");
    click("calendar-week");
    equal(displayed("week-days"), true, "В недельном виде видны дни недели");
    equal(displayed("day-overview"), false, "Недельный вид скрывает расписание дня");
    click("calendar-month");
    equal(displayed("month-overview"), true, "В месячном виде показан месяц");
    equal(displayed("week-days"), false, "В месячном виде полоска недели скрыта");
  } finally {
    frame.width = "900";
  }
});

await scenario("Панель без даты следует фильтру, поддерживает выполнение и возврат", async () => {
  const children = await addEntry("Детское дело", { category: "Дети" });
  const ordinary = await addEntry("Обычное дело");
  await addEntry("Встреча без даты", { type: "meeting" });
  click("show-calendar");
  click("backup-summary");
  click("undated-summary");
  equal(byId("backup-menu").contains(byId("undated-panel")), true, "Задачи без даты доступны в меню");
  equal(byId("undated-panel").open, true, "Панель раскрылась");
  equal(byId("undated-entries").querySelectorAll(".entry").length, 2, "В панели только задачи без даты");
  select("category-filter", "Дети");
  equal(titles(byId("undated-entries")), children.title, "Фильтр оставил детскую задачу");
  equal(byId("undated-count").textContent.includes("1"), true, "Счётчик учитывает фильтр");
  click(`undated-action-${children.id}`);
  await until(() => !byId("undated-empty").hidden, "Выполненная задача осталась в панели");
  click("show-list");
  equal(titles(section("completed")), children.title, "Задача без даты появилась в выполненных");
  click(`action-${children.id}`);
  await until(() => !stored().entries.find(({ id }) => id === children.id).completed, "Задача не возвращена в открытые");
  click("show-calendar");
  equal(titles(byId("undated-entries")), children.title, "Открытая задача вернулась в панель");
  equal(Boolean(byId(`undated-entry-${ordinary.id}`)), false, "Посторонняя задача скрыта фильтром");
});

await scenario("Перенос через кнопку, запрет прошедшей даты и зачёркивание", async () => {
  const task = await addEntry("Пробная задача для переноса", { category: "Дети" });
  click("show-calendar");
  click("backup-summary");
  click("undated-summary");
  click(`undated-move-${task.id}`);
  equal(byId("move-date").min, dateAround(), "Выбор даты начинается с текущего дня");
  fill("move-date", dateAround(-1));
  click("confirm-move");
  visibleError("move-error");
  equal(stored().entries[0].date, null, "Вчерашняя дата не сохранена");
  const destination = dateAround(8);
  fill("move-date", destination);
  click("confirm-move");
  await until(() => !byId("move-dialog").open, "Перенос не завершился");
  equal(stored().entries[0].date, destination, "Перенос сохранился");
  equal(stored().entries[0].categoryId, task.categoryId, "Перенос сохранил категорию");
  equal(titles(byId("undated-entries")), "", "Назначенная задача ушла из панели");
  equal(titles(calendarColumn(destination)), task.title, "Календарь открыл день назначения");
  equal(byId(`action-${task.id}`).type, "checkbox", "У задачи есть галочка выполнения");
  equal(byId(`action-${task.id}`).checked, false, "У открытой задачи галочка снята");
  click(`action-${task.id}`);
  await until(() => byId(`entry-${task.id}`).querySelector("s"), "Выполненная задача не зачёркнута");
  await openPage(frame, "calendar");
  click("next-week");
  if (!calendarColumn(destination)) click("next-week");
  equal(Boolean(byId(`entry-${task.id}`).querySelector("s")), true, "Зачёркивание осталось после повторного открытия");
  equal(byId(`action-${task.id}`).checked, true, "Галочка сохранена после повторного открытия");
  click(`action-${task.id}`);
  await until(() => !byId(`entry-${task.id}`).querySelector("s"), "Возврат в открытые не снял зачёркивание");
});

await scenario("Перетаскивание из панели и между днями, прошедший день недоступен", async () => {
  const task = await addEntry("Задача для мыши");
  click("show-calendar");
  click("backup-summary");
  click("undated-summary");
  function dragTo(target) {
    const row = (byId(`undated-entry-${task.id}`) ?? byId(`entry-${task.id}`)).closest("li");
    equal(row.draggable, true, "Задачу можно перетаскивать");
    const dataTransfer = new view.DataTransfer();
    row.dispatchEvent(new view.DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
    target.dispatchEvent(new view.DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
    target.dispatchEvent(new view.DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    row.dispatchEvent(new view.DragEvent("dragend", { bubbles: true, dataTransfer }));
  }
  const past = dateAround(-1);
  if (!byId(`day-${past}`)) click("previous-week");
  dragTo(byId(`day-${past}`));
  visibleError("drop-error");
  equal(stored().entries[0].date, null, "Перетаскивание в прошлое ничего не записало");
  click("today");
  click("calendar-week");
  click("next-week");
  const [first, second] = [...byId("week-days").children].map((button) => button.id.slice(4));
  dragTo(byId(`day-${first}`));
  await until(() => stored().entries[0].date === first, "Задача не перенеслась из панели");
  dragTo(calendarColumn(second));
  await until(() => stored().entries[0].date === second, "Задача не перенеслась между днями");
  equal(titles(calendarColumn(first)), "", "Прежний день освобождён");
  equal(titles(calendarColumn(second)), task.title, "Во втором дне одна запись");
});

await scenario("Форма запрещает новую дату в прошлом и сохраняет старую просроченную задачу", async () => {
  click("add");
  fill("title", "Пробная просроченная задача");
  fill("date", dateAround(-1));
  click("save");
  visibleError("date-error");
  equal(stored(), null, "Создание задачи задним числом заблокировано");
  fill("date", dateAround());
  await save();
  const document = stored();
  const [task] = document.entries;
  task.date = dateAround(-2);
  localStorage.setItem(key, JSON.stringify(document));
  await openPage();
  openEntry(task);
  fill("title", "Уточнение просроченной задачи");
  await save();
  equal(stored().entries[0].date, task.date, "Правка названия не требует менять прошедшую дату");
  openEntry(task);
  fill("date", dateAround(-1));
  click("save");
  visibleError("date-error");
  equal(stored().entries[0].date, task.date, "Правка на другой прошедший день отклонена");
  fill("date", task.date);
  await save();
  click(`action-${task.id}`);
  await until(() => stored().entries[0].completed, "Просроченная задача не отмечается выполненной");
});

await scenario("Перенос задачи, встречи и мероприятия доступен в карточке календаря", async () => {
  const today = dateAround();
  const task = await addEntry("Разовая задача", { date: today });
  const meeting = await addEntry("Пробная встреча", { type: "meeting", date: today, start: "09:30" });
  const event = await addEntry("Пробное мероприятие", { type: "event", date: today, start: "17:15" });
  openEntry(meeting);
  fill("end-time", "10:45");
  await save();

  click("show-calendar");
  const destination = dateAround(8);
  for (const record of [task, meeting, event]) {
    click("today");
    openEntry(record);
    click("move-record");
    equal(byId("move-dialog").open, true, "Карточка открыла перенос записи");
    fill("move-date", destination);
    click("confirm-move");
    await until(() => !byId("move-dialog").open, "Перенос записи не завершился");
    const saved = stored().entries.find(({ id }) => id === record.id);
    equal(saved.date, destination, "Сохранилась новая дата");
    equal(saved.startTime, record.startTime, "Перенос сохранил время начала");
    equal(saved.endTime, record.id === meeting.id ? "10:45" : record.endTime, "Перенос сохранил время окончания");
    equal(byId(`entry-${record.id}`).closest(".day-column").dataset.date, destination, "Запись видна в новом дне календаря");
  }
});

await scenario("Отмена записей оставляет их в календаре и сохраняется после открытия", async () => {
  const date = dateAround();
  const task = await addEntry("Пробная задача", { date });
  const meeting = await addEntry("Пробная встреча", { type: "meeting", date, start: "09:30" });
  const event = await addEntry("Пробное мероприятие", { type: "event", date });
  const undated = await addEntry("Пробная задача без даты");
  openEntry(undated);
  click("cancel-record");
  click("confirm");
  await until(() => !byId("editor").open, "Отмена задачи без даты не завершилась");
  equal(section("undated"), null, "Отменённая задача ушла из активных записей без даты");
  click("show-calendar");
  for (const record of [task, meeting, event]) {
    openEntry(record);
    click("cancel-record");
    equal(byId("confirmation").open, true, "Отмена требует подтверждения");
    click("keep");
    equal(stored().entries.find(({ id }) => id === record.id).cancelled, false, "Отказ от отмены оставляет запись активной");
    click("cancel-record");
    click("confirm");
    await until(() => !byId("editor").open, "Подтверждённая отмена не завершилась");
    const title = byId(`entry-${record.id}`);
    equal(title.closest(".day-column").dataset.date, date, "Запись осталась на прежнем дне");
    equal(Boolean(title.querySelector("s")), true, "Название отменённой записи зачёркнуто");
    equal(title.parentElement.querySelector(".entry-details").textContent.includes("Отменено"), true, "Календарь показывает отметку отмены");
  }
  await openPage(frame, "calendar");
  equal(stored().entries.filter(({ cancelled }) => cancelled).length, 4, "Все отметки отмены сохранены");
  equal(Boolean(byId(`entry-${meeting.id}`).querySelector("s")), true, "Зачёркивание сохранено после открытия");
  click("show-list");
  equal(section("today"), null, "Отменённые записи не входят в активные записи на сегодня");
  equal(section("cancelled").querySelectorAll(".entry-title").length, 4, "Все отменённые записи доступны отдельно");
  openEntry(undated);
  click("cancel-record");
  click("confirm");
  await until(() => !byId("editor").open, "Возврат задачи без даты не завершился");
  equal(byId(`entry-${undated.id}`).closest("section"), section("undated"), "Задача вернулась в активные записи без даты");
  openEntry(meeting);
  click("cancel-record");
  click("confirm");
  await until(() => !byId("editor").open, "Возврат отменённой записи не завершился");
  equal(Boolean(byId(`entry-${meeting.id}`).querySelector("s")), false, "Возврат записи снял зачёркивание");
  equal(byId(`entry-${meeting.id}`).closest("section"), section("today"), "Встреча вернулась в записи на сегодня");
  equal(stored().entries.find(({ id }) => id === meeting.id).startTime, "09:30", "При возврате сохранилось время");
});

await scenario("Часовая сетка разделяет записи на весь день и записи со временем", async () => {
  const date = dateAround();
  const allDay = await addEntry("Мероприятие на весь день", { type: "event", date });
  const first = await addEntry("Начало в девять", { type: "meeting", date, start: "09:00" });
  const second = await addEntry("Начало в половине десятого", { type: "event", date, start: "09:30" });
  const later = await addEntry("Вечерняя встреча", { type: "meeting", date, start: "20:00" });
  click("show-calendar");
  const labels = [...byId("week-columns").querySelectorAll(".hour-labels li")];
  equal(labels.length, 24, "Видны все 24 часа");
  equal(labels[0].textContent, "00:00", "Первый час суток");
  equal(labels.at(-1).textContent, "23:00", "Последний час суток");
  equal(titles(calendarColumn(date).querySelector(".all-day-entries")), allDay.title, "Событие без времени над часовой сеткой");
  const box = ({ id }) => byId(`entry-${id}`).closest(".entry").getBoundingClientRect();
  const hour9 = labels[9].getBoundingClientRect();
  const withinOnePixel = (first, second) => Math.abs(first - second) <= 1;
  equal(withinOnePixel(box(first).top, hour9.top), true, "Запись на 09:00 стоит на линии своего часа");
  equal(withinOnePixel(box(second).top, hour9.top + hour9.height / 2), true, "Запись на 09:30 стоит посередине часа");
  equal(box(first).right <= box(second).left + 1, true, "Одновременные записи не перекрываются");
  equal(withinOnePixel(box(later).top, labels[20].getBoundingClientRect().top), true, "Вечерняя запись находится у 20:00");
});

await scenario("В форме можно выбрать дату из календаря и сохранить запись", async () => {
  click("add");
  click("pick-date");
  equal(byId("date-picker").open, true, "Открыт выбор даты");
  const now = new Date();
  const firstNextMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1)).toISOString().slice(0, 10);
  click("picker-next");
  click(`pick-${firstNextMonth}`);
  equal(byId("date-picker").open, false, "После выбора календарь закрылся");
  equal(byId("date").value, formatted(firstNextMonth), "Выбранная дата подставилась в форму");
  fill("title", "Выбранный в календаре день");
  await save();
  equal(stored().entries[0].date, firstNextMonth, "Выбранная дата сохранилась");
});

function setClock(hours, minutes) {
  setTestDate(dateAround(), hours, minutes);
}

function setTestDate(date, hours = 12, minutes = 0) {
  const RealDate = view.Date;
  const fixed = new RealDate(`${date}T00:00:00`);
  fixed.setHours(hours, minutes, 0, 0);
  view.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [fixed.getTime()]));
    }
  };
}

function occurrenceId(record, date, action = "entry") {
  return `occurrence-${action}-${record.id}-${date}`;
}

function savedEntry(record) {
  return stored().entries.find(({ id }) => id === record.id);
}

function slotAt(date, hour) {
  return byId(`slot-${date}-${hour}`);
}

function slotY(slot, minute) {
  const { top, height } = slot.getBoundingClientRect();
  return Math.ceil(top + height * minute / 60 + .01);
}

function clickTime(date, hour, minute) {
  const slot = slotAt(date, hour);
  slot.dispatchEvent(new view.MouseEvent("click", { bubbles: true, detail: 1, clientY: slotY(slot, minute) }));
}

await scenario("Щелчок открывает форму на нужную минуту, а прошедшее время недоступно", async () => {
  setClock(15, 20);
  const day = dateAround();
  click("show-calendar");
  clickTime(day, 15, 5);
  equal(byId("editor").open, false, "Прошедшая часть текущего часа не открывает добавление");
  visibleError("drop-error");
  clickTime(day, 15, 35);
  equal(byId("editor").open, true, "Свободное время открывает добавление");
  equal(byId("date").value, formatted(day), "У формы дата выбранного дня");
  equal(byId("start-time").value, "15:35", "У формы выбрана нужная минута");
  fill("title", "Пробная задача в сетке");
  fill("start-time", "15:19");
  click("save");
  visibleError("start-time-error");
  equal(stored(), null, "Ручной ввод не обходит запрет прошедшего времени");
  fill("start-time", "15:35");
  await save();
  const task = stored().entries[0];
  equal(task.startTime, "15:35", "Время задачи сохранено");
  await openPage(frame, "calendar");
  setClock(16, 0);
  equal(byId(`entry-${task.id}`).closest(".timed-entries") !== null, true, "После открытия задача остаётся на сетке");
  openEntry(task);
  equal(byId("start-time").value, "15:35", "В карточке осталось время начала");
  fill("title", "Уточнённая задача с прошедшим сроком");
  await save();
  equal(stored().entries[0].startTime, "15:35", "Правка названия не меняет ранее сохранённое время");
});

await scenario("Перенос задачи из карточки и мышью учитывает прошедшие часы", async () => {
  setClock(15, 20);
  const day = dateAround();
  const task = await addEntry("Пробный перенос на час", { date: day, start: "17:00" });
  click("show-calendar");
  openEntry(task);
  click("move-record");
  fill("move-time", "14:00");
  click("confirm-move");
  visibleError("move-error");
  equal(stored().entries[0].startTime, "17:00", "Кнопка не переносит на прошедший час");
  fill("move-time", "16:00");
  click("confirm-move");
  await until(() => !byId("move-dialog").open, "Перенос на будущее время не завершился");
  equal(stored().entries[0].startTime, "16:00", "Перенос через карточку изменил время");

  function dragTo(hour, minute) {
    const row = byId(`entry-${task.id}`).closest("li");
    const target = slotAt(day, hour);
    const dataTransfer = new view.DataTransfer();
    const coordinates = { clientY: slotY(target, minute) };
    const send = (element, type) => element.dispatchEvent(new view.DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer, ...coordinates,
    }));
    send(row, "dragstart");
    send(target, "dragover");
    send(target, "drop");
    send(row, "dragend");
  }
  dragTo(15, 5);
  visibleError("drop-error");
  equal(stored().entries[0].startTime, "16:00", "Мышь не переносит на прошедший час");
  dragTo(18, 30);
  await until(() => stored().entries[0].startTime === "18:30", "Перетаскивание не назначило будущую минуту");
});

await scenario("Ежедневные и еженедельные серии переходят через границу месяца", async () => {
  setTestDate("2027-01-30");
  click("add");
  fill("title", "Задача без начальной даты");
  fill("repeat", "daily");
  equal(byId("date").required, true, "Первый случай серии требует даты");
  click("save");
  visibleError("date-error");
  equal(stored(), null, "Серия без начальной даты не создана");
  fill("date", "2027-01-30");
  await save();
  const task = stored().entries[0];
  const meeting = await addEntry("Еженедельная встреча", { type: "meeting", repeat: "weekly", date: "2027-01-30", start: "16:00" });
  const event = await addEntry("Ежедневное мероприятие", { type: "event", repeat: "daily", date: "2027-01-31" });
  equal(stored().entries.length, 3, "В хранилище по одной записи на серию");

  click("show-calendar");
  click("today");
  click("calendar-week");
  equal(Boolean(byId(occurrenceId(task, "2027-01-29"))), false, "До начала серии нет случаев");
  equal(Boolean(byId(occurrenceId(task, "2027-01-30"))), true, "Первый случай есть в день начала");
  equal(Boolean(byId(occurrenceId(task, "2027-01-31"))), true, "Ежедневный случай есть и на следующий день");
  click("next-week");
  equal(Boolean(byId(occurrenceId(task, "2027-02-01"))), true, "Ежедневная серия продолжилась в феврале");
  equal(Boolean(byId(occurrenceId(event, "2027-02-01"))), true, "Ежедневное мероприятие появилось в феврале");
  equal(Boolean(byId(occurrenceId(meeting, "2027-02-06"))), true, "Встреча повторилась в тот же день недели");
  equal(Boolean(byId(occurrenceId(meeting, "2027-02-05"))), false, "На день раньше встречи нет");
});

await scenario("Список ограничивает открытые случаи тридцатью днями и сохраняет старые отметки", async () => {
  setTestDate("2027-01-01");
  const task = await addEntry("Ежедневная проверка", { repeat: "daily", date: "2027-01-01" });
  const meeting = await addEntry("Ежедневная встреча", { type: "meeting", repeat: "daily", date: "2027-01-01" });
  click(occurrenceId(task, "2027-01-01", "action"));
  await until(() => savedEntry(task).completedDates.includes("2027-01-01"), "Выполнение первого случая не сохранилось");

  setTestDate("2027-03-10");
  click("show-list");
  const belongsTo = (record, date, group) => Boolean(section(group)?.contains(byId(occurrenceId(record, date))));
  equal(belongsTo(task, "2027-01-01", "completed"), true, "Старый выполненный случай доступен в списке");
  equal(belongsTo(task, "2027-02-08", "overdue"), true, "Ровно 30 дней назад входит в просроченные");
  equal(Boolean(byId(occurrenceId(task, "2027-02-07"))), false, "Открытый случай старше 30 дней отсутствует в списке");
  equal(Boolean(byId(occurrenceId(meeting, "2027-03-09"))), false, "Прошедшая встреча отсутствует в списке");
  equal(belongsTo(meeting, "2027-03-10", "today"), true, "Сегодняшняя встреча в разделе «Сегодня»");
  equal(belongsTo(meeting, "2027-04-09", "upcoming"), true, "Ровно 30 дней вперёд входит в предстоящие");
  equal(Boolean(byId(occurrenceId(meeting, "2027-04-10"))), false, "Случая через 31 день нет в списке");

  click("show-calendar");
  click("today");
  click("calendar-week");
  for (let week = 0; week < 5; week++) click("previous-week");
  equal(Boolean(byId(occurrenceId(task, "2027-02-07"))), true, "Старый открытый случай доступен в календаре");
  equal(Boolean(byId(occurrenceId(meeting, "2027-02-07"))), true, "Старая встреча доступна в календаре");
});

await scenario("Галочка действует на один случай, а правки содержания сохраняют отметки", async () => {
  const today = dateAround();
  const tomorrow = dateAround(1);
  const task = await addEntry("Повторяющаяся задача", { repeat: "daily", date: today });
  const firstAction = occurrenceId(task, today, "action");
  const nextAction = occurrenceId(task, tomorrow, "action");
  click(firstAction);
  await until(() => savedEntry(task).completedDates.includes(today), "Не сохранилась галочка одного случая");
  equal(byId(nextAction).checked, false, "Соседний случай остался открытым");
  equal(savedEntry(task).completed, false, "У всей серии нет общей галочки");
  await openPage();
  equal(byId(firstAction).checked, true, "Галочка одного случая сохранилась после открытия");

  setTestDate(tomorrow, 5);
  click("show-list");
  click(occurrenceId(task, tomorrow));
  equal(byId("date").value, formatted(today), "Карточка открыла начальную дату серии");
  equal(byId("move-record").hidden, true, "Случай не предлагается переносить отдельно");
  fill("title", "Новое имя серии");
  fill("note", "Уточнение для всей серии");
  fill("start-time", "06:00");
  select("entry-category", "Дети");
  await save();
  equal(savedEntry(task).completedDates.join(","), today, "Изменения названия, времени, заметки и категории сохранили отметки");
  equal(savedEntry(task).startTime, "06:00", "Новое время сохранено у серии со старой начальной датой");
  equal(byId(occurrenceId(task, tomorrow)).textContent, "Новое имя серии", "Правка отразилась на другом случае");
  click(firstAction);
  await until(() => savedEntry(task).completedDates.length === 0, "Возврат случая в открытые не сохранился");
  equal(byId(firstAction).checked, false, "Галочка снята только у отмеченного случая");
});

await scenario("У повторяющейся задачи нельзя установить прошедшее время на сегодня", async () => {
  setTestDate("2027-01-30", 15);
  const daily = await addEntry("Ежедневная пробная задача", { repeat: "daily", date: "2027-01-30", start: "18:00" });
  const weekly = await addEntry("Еженедельная пробная задача", { repeat: "weekly", date: "2027-01-30", start: "18:00" });
  for (const date of ["2027-01-30", "2027-01-31"]) {
    setTestDate(date, 15);
    click("show-list");
    click(occurrenceId(daily, date));
    fill("start-time", "14:00");
    click("save");
    visibleError("start-time-error");
    equal(savedEntry(daily).startTime, "18:00", "Прошедшее время не сохранено");
    fill("start-time", "18:00");
    await save();
  }

  click(occurrenceId(weekly, "2027-02-06"));
  fill("start-time", "14:00");
  await save();
  equal(savedEntry(weekly).startTime, "14:00", "Время будущего случая можно изменить");

  setTestDate("2027-02-01", 19);
  click("show-list");
  click(occurrenceId(daily, "2027-02-01"));
  fill("note", "Пробная правка записи с прошедшим временем");
  await save();
  equal(savedEntry(daily).note, "Пробная правка записи с прошедшим временем", "Правка заметки не меняет расписание");
});

await scenario("Смена правила или типа сбрасывает отметки только после подтверждения", async () => {
  setTestDate("2027-01-30");
  const task = await addEntry("Серия со сменой правила", { repeat: "daily", date: "2027-01-30" });
  const mark = async (date) => {
    click(occurrenceId(task, date, "action"));
    await until(() => savedEntry(task).completedDates.includes(date), "Не сохранилась отметка случая");
  };
  const confirmReset = async () => {
    click("save");
    equal(byId("confirmation").open, true, "Сброс отметки требует подтверждения");
    click("confirm");
    await until(() => !byId("editor").open, "Подтверждённое изменение серии не сохранено");
    equal(savedEntry(task).completedDates.length, 0, "Отметки серии сброшены");
  };

  await mark("2027-01-30");
  click(occurrenceId(task, "2027-01-30"));
  fill("repeat", "weekly");
  click("save");
  equal(byId("confirmation").open, true, "Смена частоты просит подтвердить сброс");
  click("keep");
  equal(savedEntry(task).repeat, "daily", "Отказ оставил прежнее правило");
  equal(savedEntry(task).completedDates.join(","), "2027-01-30", "Отказ сохранил прежнюю отметку");
  await confirmReset();
  equal(savedEntry(task).repeat, "weekly", "Новая частота сохранена");

  await mark("2027-01-30");
  click(occurrenceId(task, "2027-01-30"));
  fill("date", "2027-01-31");
  await confirmReset();
  equal(Boolean(byId(occurrenceId(task, "2027-01-30"))), false, "Старое расписание исчезло");

  await mark("2027-01-31");
  click(occurrenceId(task, "2027-01-31"));
  fill("type", "meeting");
  await confirmReset();
  equal(savedEntry(task).type, "meeting", "Изменился тип всей серии");
  equal(Boolean(byId(occurrenceId(task, "2027-01-31", "action"))), false, "У встречи нет галочки выполнения");
});

await scenario("Преобразование разовой задачи и удаление серии с подтверждением", async () => {
  setTestDate("2027-01-30");
  const task = await addEntry("Задача для преобразования", { date: "2027-01-30" });
  click(`action-${task.id}`);
  await until(() => savedEntry(task).completed, "Разовая задача не отмечена выполненной");
  openEntry(task);
  fill("repeat", "daily");
  click("save");
  equal(byId("confirmation").open, true, "Превращение выполненной задачи в серию запрашивает подтверждение");
  click("confirm");
  await until(() => !byId("editor").open, "Преобразование в серию не сохранено");
  equal(savedEntry(task).completed, false, "Общая отметка разовой задачи сброшена");
  const action = occurrenceId(task, "2027-01-30", "action");
  click(action);
  await until(() => savedEntry(task).completedDates.length === 1, "Отметка нового случая не сохранена");
  click(occurrenceId(task, "2027-01-30"));
  fill("repeat", "none");
  click("save");
  equal(byId("confirmation").open, true, "Преобразование серии с отметками просит подтверждение");
  click("confirm");
  await until(() => !byId("editor").open, "Преобразование в разовую задачу не сохранено");
  equal(byId(`action-${task.id}`).checked, false, "После преобразования разовая задача открыта");
  equal(savedEntry(task).completedDates.length, 0, "Отметки случаев удалены");

  openEntry(task);
  fill("repeat", "daily");
  await save();
  click(action);
  await until(() => savedEntry(task).completedDates.length === 1, "Отметка перед удалением не сохранилась");
  click(occurrenceId(task, "2027-01-31"));
  click("remove");
  equal(byId("confirmation").open, true, "Удаление серии требует подтверждения");
  click("keep");
  equal(savedEntry(task).completedDates.length, 1, "Отмена удаления оставила серию и отметку");
  click("remove");
  click("confirm");
  await until(() => !byId("editor").open, "Удаление серии не завершилось");
  equal(stored().entries.length, 0, "Серия и её отметки удалены из хранилища");
  equal(Boolean(byId(occurrenceId(task, "2027-01-30"))), false, "Удалён прошлый случай");
  equal(Boolean(byId(occurrenceId(task, "2027-01-31"))), false, "Удалён следующий случай");
});

function importJson(entries) {
  return JSON.stringify({ format: "planner-import", version: 1, entries });
}

function checkImport(text) {
  fill("import-text", text);
  click("check-import");
}

async function applyImport() {
  click("apply-import");
  await until(() => !byId("import-dialog").open, "Подтверждённое добавление не завершилось");
}

await scenario("Вставка JSON показывает записи, новые категории и одинаковые строки", async () => {
  const date = dateAround();
  const allDay = { type: "meeting", title: "Пробная встреча на весь день", date, category: " Кружки " };
  click("open-import");
  checkImport(importJson([
    allDay,
    { ...allDay, title: "  Пробная встреча на весь день  ", category: "кРУЖКИ", startTime: null },
    { type: "meeting", title: "Встреча без даты" },
    { type: "event", title: "Пробное занятие", category: " <b>Тест</b> ", date, startTime: "17:00", endTime: "18:00", repeat: "weekly", note: "<i>Заметка</i>" },
  ]));
  equal(byId("import-preview").hidden, false, "Появился предпросмотр");
  equal(byId("import-new-list").children.length, 3, "В предпросмотре три новые записи");
  equal(byId("import-duplicate-list").children.length, 1, "Повторная строка помечена как дубликат");
  equal(byId("import-categories").textContent.includes("Кружки"), true, "Показана новая категория");
  equal(byId("import-new-list").textContent.includes("Весь день"), true, "Встреча без времени показана на весь день");
  equal(byId("import-new-list").textContent.includes("Без даты"), true, "Показано отсутствие даты");
  equal(byId("import-new-list").querySelector("i"), null, "Заметку показывают обычным текстом");
  equal(stored(), null, "До подтверждения данные не записаны");

  await applyImport();
  const result = stored();
  equal(result.entries.length, 3, "Сохранены только новые записи");
  equal(result.categories.filter(({ name }) => name.toLowerCase() === "кружки").length, 1, "Категория создана один раз");
  equal(result.entries.find(({ title }) => title === "Встреча без даты").date, null, "Встреча без даты сохранилась");
  const event = result.entries.find(({ title }) => title === "Пробное занятие");
  equal(event.repeat, "weekly", "Сохранился еженедельный повтор");
  equal(event.endTime, "18:00", "Сохранилось время окончания");
  equal(byId("status").hidden, false, "Показан итог добавления");
  select("category-filter", "Кружки");
  equal(listed().join(" | "), allDay.title, "Новая категория сразу доступна в фильтре");
  click("show-calendar");
  equal(titles(calendarColumn(date)), allDay.title, "Добавленная встреча видна в календаре");
});

await scenario("Блоки Markdown распознаются, повторная вставка пропускает даже выполненную задачу", async () => {
  const task = { type: "task", title: "Пробное дело", category: " дети " };
  const json = importJson([task]);
  click("open-import");
  checkImport(`\n\`\`\`json\r\n${json}\r\n\`\`\`\n`);
  await applyImport();
  const record = stored().entries[0];
  click(`action-${record.id}`);
  await until(() => savedEntry(record).completed, "Добавленная задача не отмечается выполненной");
  click("open-import");
  checkImport(`\`\`\`\n${json}\n\`\`\``);
  equal(byId("import-duplicate-list").children.length, 1, "Выполненная ранее задача распознана как дубликат");
  equal(byId("apply-import").disabled, true, "Блок из дубликатов нельзя добавить повторно");
  equal(byId("import-categories").hidden, true, "Категория «Дети» найдена без учёта регистра");

  checkImport(importJson([{ ...task, note: "Уточнение меняет запись" }, { ...task, category: null }]));
  equal(byId("import-new-list").children.length, 2, "Другая заметка или категория отличает запись от старой");
  await applyImport();
  equal(stored().entries.length, 3, "Отличающиеся записи добавлены");
  equal(savedEntry(record).completed, true, "Повторная вставка не меняет отметку выполненной задачи");
});

await scenario("Ошибки формата и полей указывают на записи и блокируют весь импорт", async () => {
  click("open-import");
  for (const invalid of ["{", "[]", importJson([]), importJson(Array(101).fill({ type: "task", title: "Запись" })),
    JSON.stringify({ format: "planner-import", version: 2, entries: [{ type: "task", title: "Запись" }] })]) {
    checkImport(invalid);
    visibleError("import-errors");
    equal(byId("apply-import").disabled, true, "Неверный формат нельзя подтвердить");
  }
  const good = { type: "task", title: "Корректная запись" };
  checkImport(importJson([
    good,
    { type: "meeting", title: "Время без даты", startTime: "10:00" },
    { type: "event", title: "Некорректная дата", date: "2027-02-29", status: "extra" },
    { type: "task", title: "Серия без даты", repeat: "daily" },
    { type: "task", title: "Зарезервированная категория", category: " без Категории " },
  ]));
  const errors = [...byId("import-errors").children].map((item) => item.textContent);
  for (const [number, field] of [[2, "startTime"], [3, "date"], [3, "status"], [4, "date"], [5, "category"]]) {
    equal(errors.some((line) => line.includes(`Запись ${number}`) && line.includes(`«${field}»`)), true, "Ошибка содержит номер записи и поле");
  }
  equal(byId("import-preview").hidden, true, "Часть с корректными строками не предлагается к добавлению");
  equal(stored(), null, "Ошибки не оставили частично добавленных записей");
  checkImport(importJson(Array(100).fill(good)));
  equal(byId("import-new-list").children.length, 1, "Сто строк проходит проверку и остаётся одна уникальная запись");
  equal(byId("import-duplicate-list").children.length, 99, "Остальные строки распознаны как дубликаты");
});

await scenario("Правка очищает предпросмотр, отмена сохраняет прежние данные", async () => {
  await addEntry("Исходная запись");
  const before = localStorage.getItem(key);
  click("open-import");
  checkImport(importJson([{ type: "task", title: "Первый черновик", category: "Новая категория" }]));
  equal(byId("apply-import").disabled, false, "Проверенный текст можно добавить");
  fill("import-text", importJson([{ type: "task", title: "Другой черновик" }]));
  equal(byId("import-preview").hidden, true, "Правка скрыла устаревшие результаты");
  equal(byId("apply-import").disabled, true, "После правки требуется новая проверка");
  equal(localStorage.getItem(key), before, "Проверка и правка не тронули хранилище");
  click("check-import");
  equal(byId("import-new-list").textContent.includes("Другой черновик"), true, "Повторная проверка отразила правку");
  click("close-import");
  equal(byId("import-dialog").open, false, "Отмена закрыла окно");
  equal(localStorage.getItem(key), before, "Проверенные записи и категории не добавились при отмене");
});

await scenario("Отказ записи сохраняет старые данные и позволяет повторить импорт целиком", async () => {
  await addEntry("Исходное дело");
  const before = localStorage.getItem(key);
  const text = importJson([{ type: "task", title: "Новое дело", category: "Новая категория" }, { type: "event", title: "Новое событие" }]);
  click("open-import");
  checkImport(text);
  const prototype = view.Storage.prototype;
  const original = prototype.setItem;
  let attempts = 0;
  prototype.setItem = () => {
    attempts++;
    throw new view.DOMException("Пробный отказ", "QuotaExceededError");
  };
  try {
    click("apply-import");
    await until(() => !byId("import-save-error").hidden, "Ошибка сохранения не появилась в окне импорта");
    equal(attempts, 1, "Записи и категории сохраняются одной операцией");
    equal(localStorage.getItem(key), before, "Отказ не оставил частичных изменений");
    equal(byId("import-text").value, text, "Исходный текст сохранился после отказа");
    equal(byId("import-preview").hidden, false, "Предпросмотр остался доступен");
  } finally {
    prototype.setItem = original;
  }
  await applyImport();
  equal(stored().entries.length, 3, "При повторе добавились обе новые записи");
  equal(stored().categories.some(({ name }) => name === "Новая категория"), true, "При повторе сохранилась и категория");
});

function fromBackup(overrides) {
  return {
    id: "backup-entry", type: "meeting", title: "Пробная запись из копии", categoryId: null,
    date: null, startTime: null, endTime: null, note: "", repeat: "none", completed: false, completedDates: [],
    ...overrides,
  };
}

function backupDocument(entries, categories = []) {
  return { format: "personal-planner-backup", version: 1, categories, entries };
}

function openRestoreDialog() {
  click("backup-summary");
  click("restore-backup");
}

function chooseBackup(content, name = "Пробная копия.json") {
  const file = new view.File([typeof content === "string" ? content : JSON.stringify(content)], name, { type: "application/json" });
  const transfer = new view.DataTransfer();
  transfer.items.add(file);
  const input = byId("restore-file");
  input.files = transfer.files;
  input.dispatchEvent(new view.Event("change", { bubbles: true }));
}

async function loadBackup(content, name) {
  chooseBackup(content, name);
  await until(() => !byId("restore-preview").hidden, "Предпросмотр копии не появился");
}

async function confirmRestore() {
  click("confirm-restore");
  await until(() => !byId("restore-dialog").open, "Подтверждённое восстановление не завершилось");
}

async function downloadContent(button = "download-backup") {
  const host = view;
  const prototype = host.HTMLAnchorElement.prototype;
  const original = prototype.click;
  let download;
  prototype.click = function () {
    download = { name: this.download, content: host.fetch(this.href).then(async (response) => ({
      type: response.headers.get("content-type"), text: await response.text(),
    })) };
  };
  try {
    if (button === "download-backup") click("backup-summary");
    click(button);
    return { name: download.name, ...await download.content };
  } finally {
    prototype.click = original;
  }
}

await scenario("Скачанная копия содержит UTF-8 JSON, скрытые записи и отметки", async () => {
  setTestDate("2027-01-30");
  const task = await addEntry("Пробная задача для детей", { category: "Дети" });
  await addEntry("Встреча без даты", { type: "meeting" });
  const series = await addEntry("Пробная серия", { repeat: "weekly", date: "2027-01-30" });
  click(`action-${task.id}`);
  await until(() => savedEntry(task).completed, "Не сохранено выполнение задачи");
  click(occurrenceId(series, "2027-01-30", "action"));
  await until(() => savedEntry(series).completedDates.length === 1, "Не сохранено выполнение случая серии");
  select("category-filter", "Дети");
  equal(listed().length, 1, "Фильтр скрыл часть записей");
  const downloaded = await downloadContent();
  equal(downloaded.name, "planner-backup-2027-01-30.json", "Имя копии использует местную дату");
  equal(downloaded.type, "application/json;charset=utf-8", "Скачивается файл JSON в UTF-8");
  equal(JSON.stringify(JSON.parse(downloaded.text)), JSON.stringify(stored()), "Копия содержит всё сохранённое состояние независимо от фильтра");
});

await scenario("Предпросмотр копии не меняет данные, подтверждение заменяет их и сбрасывает фильтр", async () => {
  await addEntry("Старое дело", { category: "Дети" });
  select("category-filter", "Дети");
  const before = localStorage.getItem(key);
  const today = dateAround();
  const file = backupDocument([
    fromBackup({ id: "all-day", title: "Встреча на весь день", date: today, categoryId: "club" }),
    fromBackup({ id: "undated", title: "Встреча без даты" }),
    fromBackup({ id: "series", type: "task", title: "Серия из копии", date: today, repeat: "daily", completedDates: [today] }),
    fromBackup({ id: "cancelled", title: "Отменённая встреча", date: today, startTime: "09:30", cancelled: true }),
  ], [{ id: "club", name: "Кружки" }]);

  openRestoreDialog();
  await loadBackup(`\uFEFF${JSON.stringify(file)}`);
  equal(byId("restore-count").textContent.includes("4"), true, "Предпросмотр показывает количество записей");
  equal(byId("restore-count").textContent.includes("1"), true, "Предпросмотр показывает количество категорий");
  equal(localStorage.getItem(key), before, "Выбор файла не меняет старые данные");
  const current = await downloadContent("download-before-restore");
  equal(JSON.stringify(JSON.parse(current.text)), before, "Перед заменой можно скачать старые данные");
  await confirmRestore();
  equal(byId("category-filter").value, "", "После замены выбран фильтр «Все категории»");
  equal(JSON.stringify(stored()), JSON.stringify(file), "Данные целиком заменены содержимым файла");
  equal(titles(section("undated")), "Встреча без даты", "Встреча без даты появилась в списке");
  equal(byId(occurrenceId(file.entries[2], today, "action")).checked, true, "Восстановилась отметка серии");
  click("show-calendar");
  equal(byId("entry-all-day").closest(".all-day-entries") !== null, true, "Встреча без времени появилась на весь день");
  equal(Boolean(byId("entry-cancelled").querySelector("s")), true, "Восстановилась отменённая встреча");
  await openPage();
  equal(JSON.stringify(stored()), JSON.stringify(file), "Повторное открытие сохранило точное содержимое копии");
  const after = await downloadContent();
  equal(JSON.stringify(JSON.parse(after.text)), JSON.stringify(file), "Последующая копия совпадает по содержимому");
});

await scenario("Неверные версии, ссылки, время и отметки не допускаются к восстановлению", async () => {
  await addEntry("Текущая проверочная запись");
  const before = localStorage.getItem(key);
  const today = dateAround();
  const tomorrow = dateAround(1);
  openRestoreDialog();
  const invalidFiles = [
    "{ошибка JSON",
    importJson([{ type: "task", title: "Чужой формат" }]),
    { ...backupDocument([]), version: 2 },
    backupDocument([fromBackup({ categoryId: "missing" })]),
    backupDocument([fromBackup({ startTime: "09:00" })]),
    backupDocument([fromBackup({ type: ["meeting"] })]),
    backupDocument([fromBackup({ type: "task", date: today, repeat: "weekly", completedDates: [tomorrow] })]),
    backupDocument([fromBackup({ type: "task", date: today, repeat: "daily", completedDates: [today, today] })]),
    backupDocument([], [{ id: "1", name: "Кружки" }, { id: "2", name: "кружки" }]),
  ];
  for (const invalid of invalidFiles) {
    chooseBackup(invalid);
    await until(() => !byId("restore-error").hidden, "Неверная копия не была отклонена");
    equal(byId("confirm-restore").disabled, true, "Ошибку нельзя подтвердить");
    equal(byId("restore-preview").hidden, true, "Предпросмотр неверной копии скрыт");
    equal(localStorage.getItem(key), before, "Неверный файл не изменил старые данные");
  }
});

await scenario("Повторный выбор файла меняет предпросмотр, отмена сохраняет прежнюю копию", async () => {
  await addEntry("Прежнее дело", { category: "Дети" });
  select("category-filter", "Дети");
  const before = localStorage.getItem(key);
  const first = backupDocument([fromBackup({ id: "first" })]);
  const next = backupDocument([]);
  openRestoreDialog();
  const prototype = view.File.prototype;
  const original = prototype.text;
  let finishFirst;
  prototype.text = function () {
    return this.name === "Медленная копия.json" ? new Promise((resolve) => { finishFirst = resolve; }) : original.call(this);
  };
  try {
    chooseBackup(first, "Медленная копия.json");
    await loadBackup(next, "Новая копия.json");
    finishFirst(JSON.stringify(first));
    await Promise.resolve();
    await Promise.resolve();
    equal(byId("restore-filename").textContent, "Новая копия.json", "Опоздавшее чтение не подменяет выбранную копию");
    click("cancel-restore");
    equal(localStorage.getItem(key), before, "Отмена не заменила данные");
    equal(byId("category-filter").selectedOptions[0].text, "Дети", "Отмена сохранила фильтр");
  } finally {
    prototype.text = original;
  }
});

await scenario("Отказ сохранения оставляет прежние данные и позволяет повторить замену", async () => {
  await addEntry("Прежняя запись", { category: "Дети" });
  select("category-filter", "Дети");
  const before = localStorage.getItem(key);
  const file = backupDocument([fromBackup()]);
  openRestoreDialog();
  await loadBackup(file);
  const prototype = view.Storage.prototype;
  const original = prototype.setItem;
  let attempts = 0;
  prototype.setItem = () => {
    attempts++;
    throw new view.DOMException("Пробный отказ", "QuotaExceededError");
  };
  try {
    click("confirm-restore");
    await until(() => !byId("restore-save-error").hidden, "Отказ записи не показан");
    equal(attempts, 1, "Замена выполняется одной записью");
    equal(localStorage.getItem(key), before, "Отказ не оставил частичных изменений");
    equal(byId("category-filter").selectedOptions[0].text, "Дети", "Отказ не сбросил фильтр");
    equal(byId("restore-preview").hidden, false, "Выбранная копия осталась в предпросмотре");
  } finally {
    prototype.setItem = original;
  }
  await confirmRestore();
  equal(JSON.stringify(stored()), JSON.stringify(file), "Повторная попытка целиком заменила данные");
});

await scenario("Резервная копия восстанавливает планировщик после повреждения хранилища", async () => {
  const damaged = "{повреждённые записи";
  localStorage.setItem(key, damaged);
  await openPage();
  visibleError("storage-error");
  equal(byId("download-backup").disabled, true, "Повреждённые данные нельзя скачать как корректную копию");
  openRestoreDialog();
  const file = backupDocument([fromBackup({ title: "Встреча после восстановления" })]);
  await loadBackup(file);
  equal(byId("download-before-restore").hidden, true, "Нет предложения скачать повреждённые данные");
  equal(localStorage.getItem(key), damaged, "До подтверждения исходное значение сохранено");
  await confirmRestore();
  equal(byId("storage-error").hidden, true, "Успешное восстановление сняло ошибку");
  equal(byId("add").disabled, false, "Планировщик снова работает");
  click("show-list");
  equal(listed().join(" | "), "Встреча после восстановления", "Восстановленные данные появились в списке");
});

const report = document.createElement("script");
report.id = "test-results";
report.type = "application/json";
report.textContent = JSON.stringify(results).replaceAll("<", "\\u003c");
document.body.append(report);
