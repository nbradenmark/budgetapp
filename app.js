const accountBalanceInput = document.querySelector("#account-balance");
const categoryList = document.querySelector("#category-list");
const categoryCount = document.querySelector("#category-count");
const allocatedTotal = document.querySelector("#allocated-total");
const remainingBalance = document.querySelector("#remaining-balance");
const balanceCard = document.querySelector("#balance-card");
const balanceNote = document.querySelector("#balance-note");
const storageStatus = document.querySelector("#storage-status");
const resetButton = document.querySelector("#reset-budget");
const addCategoryButton = document.querySelector("#add-category");
const categoryDialog = document.querySelector("#category-dialog");
const categoryForm = document.querySelector("#category-form");
const newCategoryName = document.querySelector("#new-category-name");
const newCategoryAmount = document.querySelector("#new-category-amount");
const cancelCategoryButton = document.querySelector("#cancel-category");
const chartSlices = document.querySelector("#chart-slices");
const chartTotal = document.querySelector("#chart-total");
const chartBalance = document.querySelector("#chart-balance");
const chartDetailName = document.querySelector("#chart-detail-name");
const chartDetailValue = document.querySelector("#chart-detail-value");
const storageKey = "min-budget-v1";

const currencyFormatter = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const percentFormatter = new Intl.NumberFormat("sv-SE", {
  maximumFractionDigits: 1,
});

const initialCategories = Array.from(categoryList.querySelectorAll(".category-row"), (row) => {
  const nameElement = row.querySelector(".category-name");
  const name = Array.from(nameElement.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join("")
    .trim();

  return {
    name,
    amount: row.querySelector(".amount-field input").valueAsNumber,
    icon: row.querySelector(".category-icon").textContent,
  };
});

let categories = initialCategories.map((category) => ({ ...category }));

function showStorageStatus(message) {
  storageStatus.textContent = message;
  storageStatus.hidden = message.length === 0;
}

function isValidAmount(value) {
  return Number.isFinite(value) && value >= 0;
}

function isValidBudget(budget) {
  const isLegacyCategoryList = Array.isArray(budget?.categories)
    && budget.categories.length === initialCategories.length
    && budget.categories.every((category) => isValidAmount(category));
  const isStructuredCategoryList = Array.isArray(budget?.categories)
    && budget.categories.every((category) => (
      category !== null
      && typeof category === "object"
      && typeof category.name === "string"
      && category.name.trim().length > 0
      && isValidAmount(category.amount)
    ));

  return budget !== null
    && typeof budget === "object"
    && isValidAmount(budget.accountBalance)
    && (isLegacyCategoryList || isStructuredCategoryList);
}

function loadBudget() {
  try {
    const savedBudget = localStorage.getItem(storageKey);
    if (savedBudget === null) return;

    const budget = JSON.parse(savedBudget);
    if (!isValidBudget(budget)) {
      showStorageStatus("Sparade värden kunde inte läsas. Startvärdena visas.");
      return;
    }

    const restoredCategories = budget.categories.every((category) => typeof category === "number")
      ? budget.categories.map((amount, index) => ({
        ...initialCategories[index],
        amount,
      }))
      : budget.categories.map((category) => ({
        name: category.name.trim(),
        amount: category.amount,
        icon: typeof category.icon === "string" ? category.icon : "•",
      }));

    accountBalanceInput.value = String(budget.accountBalance);
    categories = restoredCategories;
  } catch {
    showStorageStatus("Sparade värden kunde inte läsas. Startvärdena visas.");
  }
}

function saveBudget() {
  const accountBalance = accountBalanceInput.valueAsNumber;
  const budget = {
    accountBalance: isValidAmount(accountBalance) ? accountBalance : 0,
    categories: categories.map((category) => ({
      name: category.name,
      amount: isValidAmount(category.amount) ? category.amount : 0,
      icon: category.icon,
    })),
  };

  try {
    localStorage.setItem(storageKey, JSON.stringify(budget));
    showStorageStatus("");
  } catch {
    showStorageStatus("Ändringarna kunde inte sparas i webbläsaren.");
  }
}

function colorForCategory(index) {
  return `hsl(${(index * 137.508) % 360} 45% 45%)`;
}

function showChartDetail(category, color, percentage) {
  chartDetailName.textContent = category.name;
  chartDetailName.style.color = color;
  chartDetailValue.textContent = `${currencyFormatter.format(category.amount)} · ${percentFormatter.format(percentage)} % av fördelat belopp`;
}

function polarToCartesian(centerX, centerY, radius, angle) {
  const radians = (angle - 90) * Math.PI / 180;
  return {
    x: centerX + radius * Math.cos(radians),
    y: centerY + radius * Math.sin(radians),
  };
}

function createSlicePath(startAngle, endAngle) {
  const outerStart = polarToCartesian(120, 120, 100, startAngle);
  const outerEnd = polarToCartesian(120, 120, 100, endAngle);
  const innerEnd = polarToCartesian(120, 120, 50, endAngle);
  const innerStart = polarToCartesian(120, 120, 50, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A 100 100 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A 50 50 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    "Z",
  ].join(" ");
}

function renderChart(total, remaining) {
  chartSlices.replaceChildren();
  chartTotal.textContent = currencyFormatter.format(total);
  chartBalance.textContent = `Återstår: ${currencyFormatter.format(remaining)}`;
  chartBalance.classList.toggle("is-negative", remaining < 0);

  const visibleCategories = categories
    .map((category, index) => ({ category, index }))
    .filter(({ category }) => category.amount > 0);

  if (visibleCategories.length === 0) {
    chartDetailName.textContent = "Inget fördelat ännu";
    chartDetailName.style.color = "";
    chartDetailValue.textContent = "Kategorier med 0 kr visas inte i diagrammet.";
    return;
  }

  chartDetailName.textContent = "Välj en kategori";
  chartDetailName.style.color = "";
  chartDetailValue.textContent = "Belopp och andel visas här.";

  let startAngle = 0;
  visibleCategories.forEach(({ category, index }) => {
    const color = colorForCategory(index);
    const percentage = category.amount / total * 100;
    const endAngle = startAngle + percentage * 3.6;
    const slice = document.createElementNS("http://www.w3.org/2000/svg", visibleCategories.length === 1 ? "circle" : "path");

    if (visibleCategories.length === 1) {
      slice.setAttribute("cx", "120");
      slice.setAttribute("cy", "120");
      slice.setAttribute("r", "75");
      slice.setAttribute("fill", "none");
      slice.setAttribute("stroke", color);
      slice.setAttribute("stroke-width", "50");
    } else {
      slice.setAttribute("d", createSlicePath(startAngle, endAngle));
      slice.setAttribute("fill", color);
      slice.setAttribute("stroke", "#ffffff");
      slice.setAttribute("stroke-width", "1.5");
    }

    slice.classList.add("chart-slice");
    slice.setAttribute("tabindex", "0");
    slice.setAttribute("role", "button");
    slice.setAttribute(
      "aria-label",
      `${category.name}: ${currencyFormatter.format(category.amount)}, ${percentFormatter.format(percentage)} procent`,
    );
    const showDetails = () => showChartDetail(category, color, percentage);
    slice.addEventListener("pointerenter", showDetails);
    slice.addEventListener("focus", showDetails);
    slice.addEventListener("click", showDetails);
    slice.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        showDetails();
      }
    });
    chartSlices.append(slice);
    startAngle = endAngle;
  });
}

function updateBudget() {
  const accountBalanceValue = accountBalanceInput.valueAsNumber;
  const accountBalance = isValidAmount(accountBalanceValue) ? accountBalanceValue : 0;
  const allocated = categories.reduce((total, category) => total + category.amount, 0);
  const remaining = accountBalance - allocated;

  allocatedTotal.textContent = currencyFormatter.format(allocated);
  remainingBalance.textContent = currencyFormatter.format(remaining);
  balanceCard.classList.toggle("is-negative", remaining < 0);
  balanceCard.classList.toggle("is-positive", remaining >= 0);
  balanceNote.textContent = remaining < 0
    ? `Överfördelat med ${currencyFormatter.format(Math.abs(remaining))}`
    : remaining === 0
      ? "Hela saldot är fördelat"
      : "Kvar att fördela";

  renderChart(allocated, remaining);
}

function handleBudgetChange() {
  updateBudget();
  saveBudget();
  window.dispatchEvent(new CustomEvent("budgetchange", {
    detail: getBudgetSnapshot(),
  }));
}

function getBudgetSnapshot() {
  return {
    accountBalance: isValidAmount(accountBalanceInput.valueAsNumber)
      ? accountBalanceInput.valueAsNumber
      : 0,
    categories: categories.map(({ name, amount, icon }) => ({ name, amount, icon })),
  };
}

function applyBudgetSnapshot(snapshot) {
  const isValidSnapshot = snapshot !== null
    && typeof snapshot === "object"
    && isValidAmount(snapshot.accountBalance)
    && Array.isArray(snapshot.categories)
    && snapshot.categories.every((category) => (
      category !== null
      && typeof category === "object"
      && typeof category.name === "string"
      && category.name.trim().length > 0
      && isValidAmount(category.amount)
    ));
  if (!isValidSnapshot) throw new Error("Molnbudgeten har ett ogiltigt format.");

  accountBalanceInput.value = String(snapshot.accountBalance);
  categories = snapshot.categories.map((category) => ({
    name: category.name.trim(),
    amount: category.amount,
    icon: typeof category.icon === "string" ? category.icon : "•",
  }));
  renderCategories();
  updateBudget();
  saveBudget();
}

function renderCategories() {
  categoryList.replaceChildren();
  categoryCount.textContent = `${categories.length} ${categories.length === 1 ? "kategori" : "kategorier"}`;

  categories.forEach((category, index) => {
    const row = document.createElement("div");
    row.className = "category-row";

    const nameGroup = document.createElement("div");
    nameGroup.className = "category-name";

    const icon = document.createElement("span");
    icon.className = "category-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = category.icon;

    const nameInput = document.createElement("input");
    nameInput.className = "category-name-input";
    nameInput.type = "text";
    nameInput.maxLength = 60;
    nameInput.value = category.name;
    nameInput.setAttribute("aria-label", `${category.name}, kategorinamn`);

    const amountField = document.createElement("span");
    amountField.className = "amount-field";

    const amountInput = document.createElement("input");
    amountInput.type = "number";
    amountInput.min = "0";
    amountInput.step = "0.01";
    amountInput.value = String(category.amount);
    amountInput.setAttribute("aria-label", `${category.name}, kronor`);

    const currency = document.createElement("span");
    currency.textContent = "kr";

    const removeButton = document.createElement("button");
    removeButton.className = "remove-category";
    removeButton.type = "button";
    removeButton.textContent = "×";
    removeButton.setAttribute("aria-label", `Ta bort ${category.name}`);
    removeButton.title = `Ta bort ${category.name}`;

    nameGroup.append(icon, nameInput);
    amountField.append(amountInput, currency);
    row.append(nameGroup, amountField, removeButton);
    categoryList.append(row);

    nameInput.addEventListener("input", () => {
      const name = nameInput.value.trim();
      if (name.length === 0) return;

      category.name = name;
      nameInput.setAttribute("aria-label", `${name}, kategorinamn`);
      amountInput.setAttribute("aria-label", `${name}, kronor`);
      removeButton.setAttribute("aria-label", `Ta bort ${name}`);
      removeButton.title = `Ta bort ${name}`;
      handleBudgetChange();
    });
    nameInput.addEventListener("blur", () => {
      nameInput.value = category.name;
    });
    amountInput.addEventListener("input", () => {
      const amount = amountInput.valueAsNumber;
      category.amount = isValidAmount(amount) ? amount : 0;
      handleBudgetChange();
    });
    removeButton.addEventListener("click", () => {
      const confirmed = window.confirm(`Vill du ta bort kategorin "${category.name}"?`);
      if (!confirmed) return;

      categories.splice(index, 1);
      renderCategories();
      handleBudgetChange();
    });
  });
}

function resetBudget() {
  accountBalanceInput.value = accountBalanceInput.defaultValue;
  categories = initialCategories.map((category) => ({ ...category }));
  renderCategories();
  handleBudgetChange();
}

addCategoryButton.addEventListener("click", () => {
  categoryForm.reset();
  newCategoryAmount.value = "0";
  newCategoryName.setCustomValidity("");
  categoryDialog.showModal();
});

newCategoryName.addEventListener("input", () => {
  newCategoryName.setCustomValidity("");
});

categoryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = newCategoryName.value.trim();
  const amount = newCategoryAmount.valueAsNumber;

  if (name.length === 0) {
    newCategoryName.setCustomValidity("Ange ett namn för kategorin.");
    newCategoryName.reportValidity();
    return;
  }
  if (!isValidAmount(amount)) {
    newCategoryAmount.reportValidity();
    return;
  }

  categories.push({ name, amount, icon: "•" });
  categoryDialog.close();
  renderCategories();
  handleBudgetChange();
});

cancelCategoryButton.addEventListener("click", () => categoryDialog.close());
accountBalanceInput.addEventListener("input", handleBudgetChange);
resetButton.addEventListener("click", () => {
  const confirmed = window.confirm("Återställa kontosaldot och alla kategorier till 0 kr? Om du är inloggad synkroniseras nollvärdena även till din molnbudget.");
  if (confirmed) resetBudget();
});

window.budgetApp = {
  getSnapshot: getBudgetSnapshot,
  applySnapshot: applyBudgetSnapshot,
  hasSavedLocalBudget() {
    try {
      return localStorage.getItem(storageKey) !== null;
    } catch {
      return false;
    }
  },
};

loadBudget();
renderCategories();
updateBudget();
