const accountBalanceInput = document.querySelector("#account-balance");
const categoryList = document.querySelector("#category-list");
const allocatedTotal = document.querySelector("#allocated-total");
const storageStatus = document.querySelector("#storage-status");
const addCategoryButton = document.querySelector("#add-category");
const categoryDialog = document.querySelector("#category-dialog");
const categoryForm = document.querySelector("#category-form");
const newCategoryName = document.querySelector("#new-category-name");
const newCategoryIcon = document.querySelector("#new-category-icon");
const newCategoryAmount = document.querySelector("#new-category-amount");
const cancelCategoryButton = document.querySelector("#cancel-category");
const chartLayout = document.querySelector(".chart-layout");
const chartBackground = document.querySelector("#chart-background");
const chartLeaders = document.querySelector("#chart-leaders");
const chartSlices = document.querySelector("#chart-slices");
const chartLabels = document.querySelector("#chart-labels");
const chartCenter = document.querySelector("#chart-center");
const pageTitle = document.querySelector("#page-title");
const storageKey = "min-budget-v1";
const categoryCollator = new Intl.Collator("sv-SE", { sensitivity: "base" });
const chartColors = [
  "#d9783d",
  "#bd684d",
  "#e9a47d",
  "#7d8752",
  "#9ca77b",
  "#397c7a",
  "#d39b43",
  "#916b5b",
  "#c77d72",
  "#6b8c74",
  "#668c9b",
  "#b1a06b",
];

const currencyFormatter = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const editableAmountFormatter = new Intl.NumberFormat("sv-SE", {
  maximumFractionDigits: 2,
});
const centerCurrencyFormatter = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const chartPercentageFormatter = new Intl.NumberFormat("sv-SE", {
  maximumFractionDigits: 1,
});
const month = new Intl.DateTimeFormat("sv-SE", { month: "long" }).format(new Date());
pageTitle.textContent = `Utgifter ${month}`;
document.title = pageTitle.textContent;

const initialCategories = Array.from(categoryList.querySelectorAll(".category-row"), (row) => {
  const nameElement = row.querySelector(".category-name");
  const name = Array.from(nameElement.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join("")
    .trim();

  return {
    name,
    amount: Number(row.querySelector(".amount-field input").value),
    icon: row.querySelector(".category-icon").textContent,
  };
});

let categories = initialCategories.map((category) => ({ ...category }));
let currentAccountBalance = Number(accountBalanceInput.value);
let currentAccountExpression = null;
let lastChartWidth = 0;

function showStorageStatus(message) {
  storageStatus.textContent = message;
  storageStatus.hidden = message.length === 0;
}

function isValidAmount(value) {
  return Number.isFinite(value) && value >= 0;
}

function updateAccountBalanceInputSize() {
  accountBalanceInput.size = Math.max(1, accountBalanceInput.value.length);
}

function setAccountBalanceInputValue(value) {
  accountBalanceInput.value = editableAmountFormatter.format(value);
  updateAccountBalanceInputSize();
}

function parseAmountExpression(expression) {
  if (expression.trim().length === 0) return 0;

  const normalizedExpression = expression.replace(
    /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?=(?:[.,]\d+)?(?:\s*[+*/()-]|$))/g,
    (groupedNumber) => groupedNumber.replace(/[ \u00a0\u202f]/g, ""),
  );
  const tokens = [];
  let position = 0;

  while (position < normalizedExpression.length) {
    const character = normalizedExpression[position];
    if (/\s/.test(character)) {
      position += 1;
      continue;
    }

    if (/[0-9.,]/.test(character)) {
      const start = position;
      let digits = 0;
      let separators = 0;
      while (position < normalizedExpression.length && /[0-9.,]/.test(normalizedExpression[position])) {
        if (/[.,]/.test(normalizedExpression[position])) separators += 1;
        else digits += 1;
        position += 1;
      }
      if (digits === 0 || separators > 1) {
        throw new Error("Ange ett giltigt decimaltal.");
      }
      const value = Number(normalizedExpression.slice(start, position).replace(",", "."));
      if (!Number.isFinite(value)) throw new Error("Beloppet är för stort.");
      tokens.push({ type: "number", value });
      continue;
    }

    if ("+-*/()".includes(character)) {
      tokens.push({ type: character });
      position += 1;
      continue;
    }

    throw new Error("Uttrycket får bara innehålla tal och matematiska tecken.");
  }

  if (tokens.length === 0) throw new Error("Ange ett belopp eller uttryck.");

  let tokenIndex = 0;
  function parsePrimary() {
    const token = tokens[tokenIndex];
    if (token?.type === "+" || token?.type === "-") {
      tokenIndex += 1;
      const value = parsePrimary();
      return token.type === "-" ? -value : value;
    }
    if (token?.type === "number") {
      tokenIndex += 1;
      return token.value;
    }
    if (token?.type === "(") {
      tokenIndex += 1;
      const value = parseSum();
      if (tokens[tokenIndex]?.type !== ")") throw new Error("En parentes saknas.");
      tokenIndex += 1;
      return value;
    }
    throw new Error("Uttrycket är ofullständigt eller har felaktig syntax.");
  }

  function parseProduct() {
    let value = parsePrimary();
    while (tokens[tokenIndex]?.type === "*" || tokens[tokenIndex]?.type === "/") {
      const operator = tokens[tokenIndex].type;
      tokenIndex += 1;
      const right = parsePrimary();
      if (operator === "/" && right === 0) throw new Error("Det går inte att dividera med noll.");
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  }

  function parseSum() {
    let value = parseProduct();
    while (tokens[tokenIndex]?.type === "+" || tokens[tokenIndex]?.type === "-") {
      const operator = tokens[tokenIndex].type;
      tokenIndex += 1;
      const right = parseProduct();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  const result = parseSum();
  if (tokenIndex !== tokens.length) throw new Error("Uttrycket innehåller oväntade tecken.");
  const roundedResult = Math.round((result + Number.EPSILON) * 100) / 100;
  if (!Number.isFinite(roundedResult)) throw new Error("Beloppet är för stort.");
  if (roundedResult < 0) throw new Error("Beloppet kan inte vara negativt.");
  return roundedResult;
}

function isMathematicalExpression(expression) {
  return /[+*/()-]/.test(expression);
}

function commitAmountInput(input, currentAmount, currentExpression, onCommit) {
  try {
    const rawExpression = input.value.trim();
    const amount = parseAmountExpression(rawExpression);
    const expression = isMathematicalExpression(rawExpression) ? rawExpression : null;
    input.setCustomValidity("");
    input.removeAttribute("aria-invalid");
    input.value = editableAmountFormatter.format(amount);
    if (amount !== currentAmount || expression !== (currentExpression ?? null)) {
      onCommit(amount, expression);
    }
    return true;
  } catch (error) {
    input.setCustomValidity(error.message);
    input.setAttribute("aria-invalid", "true");
    input.reportValidity();
    return false;
  }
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
      && (category.expression === undefined || typeof category.expression === "string")
    ));

  return budget !== null
    && typeof budget === "object"
    && isValidAmount(budget.accountBalance)
    && (budget.accountExpression === undefined
      || budget.accountExpression === null
      || typeof budget.accountExpression === "string")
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
        ...(typeof category.expression === "string" ? { expression: category.expression } : {}),
      }));

    currentAccountBalance = budget.accountBalance;
    currentAccountExpression = typeof budget.accountExpression === "string" ? budget.accountExpression : null;
    setAccountBalanceInputValue(currentAccountBalance);
    categories = restoredCategories;
  } catch {
    showStorageStatus("Sparade värden kunde inte läsas. Startvärdena visas.");
  }
}

function saveBudget() {
  const budget = {
    accountBalance: isValidAmount(currentAccountBalance) ? currentAccountBalance : 0,
    categories: categories.map((category) => ({
      name: category.name,
      amount: isValidAmount(category.amount) ? category.amount : 0,
      icon: category.icon,
      ...(category.expression ? { expression: category.expression } : {}),
    })),
    accountExpression: currentAccountExpression,
  };

  try {
    localStorage.setItem(storageKey, JSON.stringify(budget));
    showStorageStatus("");
  } catch {
    showStorageStatus("Ändringarna kunde inte sparas i webbläsaren.");
  }
}

function colorForCategory(index) {
  return chartColors[index % chartColors.length];
}

function polarToCartesian(centerX, centerY, radius, angle) {
  const radians = (angle - 90) * Math.PI / 180;
  return {
    x: centerX + radius * Math.cos(radians),
    y: centerY + radius * Math.sin(radians),
  };
}

function createSlicePath(
  centerX,
  centerY,
  outerRadius,
  startAngle,
  endAngle,
  innerRadius = outerRadius * 0.5,
) {
  const outerStart = polarToCartesian(centerX, centerY, outerRadius, startAngle);
  const outerEnd = polarToCartesian(centerX, centerY, outerRadius, endAngle);
  const innerEnd = polarToCartesian(centerX, centerY, innerRadius, endAngle);
  const innerStart = polarToCartesian(centerX, centerY, innerRadius, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    "Z",
  ].join(" ");
}

function wrapChartLabel(value, maxCharacters, breakLongWords = true) {
  const lines = [];
  let line = "";

  String(value).split(/\s+/).forEach((word) => {
    while (breakLongWords && word.length > maxCharacters) {
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(word.slice(0, maxCharacters));
      word = word.slice(maxCharacters);
    }

    if (line && `${line} ${word}`.length > maxCharacters) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  });

  if (line) lines.push(line);
  return lines;
}

function renderChart(total, remaining) {
  chartSlices.replaceChildren();
  chartLeaders.replaceChildren();
  chartLabels.replaceChildren();

  const width = Math.max(chartLayout.clientWidth, 280);
  lastChartWidth = width;
  const isSmallScreen = width < 640;
  const padding = 6;
  const mobileBaseRadius = Math.max(58, Math.min(84, width * 0.22));
  const mobileOuterRadius = mobileBaseRadius * (width < 300 ? 1.1 : 1.15);
  const labelWidth = isSmallScreen
    ? Math.max(56, (width - 2 * mobileOuterRadius - 20) / 2)
    : Math.min(140, (width - 48) / 2);
  const outerRadius = isSmallScreen
    ? mobileOuterRadius
    : Math.max(60, Math.min(263, (width - 2 * labelWidth - 32) / 2));
  const innerRadius = isSmallScreen ? mobileBaseRadius * 0.5 : outerRadius * 0.5;
  const centerSizingRadius = isSmallScreen ? mobileBaseRadius : outerRadius;
  const textScaleRadius = isSmallScreen
    ? outerRadius
    : Math.max(60, Math.min(210, (width - 2 * Math.min(180, (width - 48) / 2) - 32) / 2));
  const fontSize = isSmallScreen
    ? Math.max(8, Math.min(10, width * 0.029))
    : Math.min(15, textScaleRadius * 0.12);
  const lineHeight = Math.ceil(fontSize * (isSmallScreen ? 11 / 9 : 14 / 12));
  const maxCharacters = Math.max(5, Math.floor((labelWidth - 8) / (fontSize * 0.62)));
  const visibleCategories = categories
    .map((category, index) => ({ category, index }))
    .filter(({ category }) => category.amount > 0);

  let startAngle = 0;
  const entries = visibleCategories.map(({ category, index }) => {
    const percentage = category.amount / total * 100;
    const endAngle = startAngle + percentage * 3.6;
    const middleAngle = startAngle + (endAngle - startAngle) / 2;
    const anchor = polarToCartesian(0, 0, 1, middleAngle);
    const preferredSide = Math.abs(anchor.x) >= Math.abs(anchor.y)
      ? (anchor.x < 0 ? "left" : "right")
      : (anchor.y < 0 ? "top" : "bottom");
    const nameLines = wrapChartLabel(
      category.icon ? `${category.icon} ${category.name}` : category.name,
      maxCharacters,
      false,
    );
    const amountLines = wrapChartLabel(
      currencyFormatter.format(category.amount),
      maxCharacters,
      !isSmallScreen,
    );
    const lines = [
      ...nameLines.map((text) => ({ text, kind: "name" })),
      ...amountLines.map((text) => ({ text, kind: "amount" })),
    ];

    startAngle = endAngle;
    return {
      category,
      index,
      startAngle: endAngle - percentage * 3.6,
      endAngle,
      middleAngle,
      percentage,
      preferredSide,
      anchor,
      lines,
      labelHeight: lines.length * lineHeight + 2,
    };
  });

  function measureLabelWidth(entry) {
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");

    entry.lines.forEach((line) => {
      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.classList.add(`chart-label-${line.kind}`);
      text.setAttribute("x", "0");
      text.setAttribute("y", String(fontSize));
      text.setAttribute("font-size", String(fontSize));
      text.textContent = line.text;
      group.append(text);
    });

    chartLabels.append(group);
    const measuredWidth = group.getBBox().width;
    group.remove();
    return measuredWidth || Math.max(...entry.lines.map((line) => line.text.length * fontSize * 0.58));
  }

  entries.forEach((entry) => {
    entry.labelWidth = measureLabelWidth(entry);
  });

  const maxLines = Math.max(3, ...entries.map((entry) => entry.lines.length));
  const labelHeight = maxLines * lineHeight + 8;
  const sideSlotCount = Math.max(1, Math.ceil(entries.length / 2));
  const baseHeight = Math.max(
    outerRadius * 2 + labelHeight * 2 + 2 * padding,
    (sideSlotCount + 2) * (labelHeight + 6) + 2 * padding,
  );
  const centerX = width / 2;
  let height = baseHeight;
  let centerY = baseHeight / 2;
  const topBottomSlots = Math.max(1, Math.floor((width - 2 * padding) / (labelWidth + 8)));
  const sideCandidates = entries.filter((entry) => entry.preferredSide === "left" || entry.preferredSide === "right");
  const topEntries = entries.filter((entry) => entry.preferredSide === "top")
    .sort((left, right) => left.anchor.x - right.anchor.x);
  const bottomEntries = entries.filter((entry) => entry.preferredSide === "bottom")
    .sort((left, right) => left.anchor.x - right.anchor.x);
  const sideOverflow = [];
  const topLabelPositions = new Map();
  const labelRowGap = labelHeight + 6;

  function packTopLabelPositions(sideEntries) {
    const positions = sideEntries.map((entry) => (
      Math.min(
        width - padding - entry.labelWidth / 2,
        Math.max(padding + entry.labelWidth / 2, centerX + entry.anchor.x * outerRadius),
      )
    ));

    for (let position = 1; position < positions.length; position += 1) {
      const spacing = (sideEntries[position - 1].labelWidth + sideEntries[position].labelWidth) / 2 + 8;
      positions[position] = Math.max(positions[position], positions[position - 1] + spacing);
    }

    if (positions.length) {
      const last = positions.length - 1;
      const max = width - padding - sideEntries[last].labelWidth / 2;

      if (positions[last] > max) {
        const overflow = positions[last] - max;
        positions.forEach((x, position) => {
          positions[position] = x - overflow;
        });
      }
    }

    for (let position = positions.length - 2; position >= 0; position -= 1) {
      const spacing = (sideEntries[position].labelWidth + sideEntries[position + 1].labelWidth) / 2 + 8;
      positions[position] = Math.min(positions[position], positions[position + 1] - spacing);
    }

    if (positions.length && positions[0] < padding + sideEntries[0].labelWidth / 2) {
      const overflow = padding + sideEntries[0].labelWidth / 2 - positions[0];
      positions.forEach((x, position) => {
        positions[position] = x + overflow;
      });
    }

    if (positions.length) {
      const desiredShift = positions.reduce(
        (sum, x, position) => sum + centerX + sideEntries[position].anchor.x * outerRadius - x,
        0,
      ) / positions.length;
      const minShift = Math.max(...positions.map(
        (x, position) => padding + sideEntries[position].labelWidth / 2 - x,
      ));
      const maxShift = Math.min(...positions.map(
        (x, position) => width - padding - sideEntries[position].labelWidth / 2 - x,
      ));
      const shift = Math.min(maxShift, Math.max(minShift, desiredShift));
      positions.forEach((x, position) => {
        positions[position] = x + shift;
      });
    }

    return positions;
  }

  function splitTopLabelRows(sideEntries) {
    const rows = [];
    const maxLabelDrift = isSmallScreen ? 22 : 36;

    sideEntries.forEach((entry) => {
      let bestRowIndex = -1;
      let bestDrift = Infinity;

      rows.forEach((row, rowIndex) => {
        const candidate = [...row, entry];
        const positions = packTopLabelPositions(candidate);
        const drift = Math.max(...positions.map(
          (x, position) => Math.abs(x - centerX - candidate[position].anchor.x * outerRadius),
        ));

        if (drift <= maxLabelDrift && drift < bestDrift) {
          bestRowIndex = rowIndex;
          bestDrift = drift;
        }
      });

      if (bestRowIndex < 0) rows.push([entry]);
      else rows[bestRowIndex].push(entry);
    });

    return rows;
  }

  const topLabelRows = [];
  const bottomLabelRows = [];

  [[topEntries, topLabelRows], [bottomEntries, bottomLabelRows]].forEach(([sideEntries, rows]) => {
    sideOverflow.push(...sideEntries.splice(topBottomSlots));
    rows.push(...splitTopLabelRows(sideEntries));
    sideEntries.splice(0, sideEntries.length, ...rows.flat());
    rows.forEach((row, rowIndex) => {
      packTopLabelPositions(row).forEach((x, position) => {
        row[position].labelRow = rowIndex;
        topLabelPositions.set(row[position], x);
      });
    });
  });

  const extraTopRows = Math.max(0, topLabelRows.length - 1);
  const extraBottomRows = Math.max(0, bottomLabelRows.length - 1);
  height = baseHeight + (extraTopRows + extraBottomRows) * labelRowGap;
  centerY = baseHeight / 2 + (extraTopRows - extraBottomRows) * labelRowGap / 2;

  sideOverflow.forEach((entry) => {
    entry.preferredSide = entry.anchor.x < 0 ? "left" : "right";
  });
  sideCandidates.push(...sideOverflow);

  const sideGroups = { left: [], right: [] };
  sideCandidates
    .sort((left, right) => left.anchor.y - right.anchor.y)
    .forEach((entry) => {
      const preferred = entry.preferredSide;
      const other = preferred === "left" ? "right" : "left";
      const side = sideGroups[preferred].length < sideSlotCount ? preferred : other;
      sideGroups[side].push(entry);
    });

  const chartSvg = document.querySelector("#budget-chart");
  chartSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  chartBackground.setAttribute("cx", String(centerX));
  chartBackground.setAttribute("cy", String(centerY));
  chartBackground.setAttribute("r", String((outerRadius + innerRadius) / 2));
  chartBackground.setAttribute("stroke-width", String(outerRadius - innerRadius));
  chartCenter.setAttribute("x", String(centerX));
  chartCenter.setAttribute("y", "0");
  chartCenter.setAttribute("text-anchor", "middle");
  const summaryAmountStyle = window.getComputedStyle(allocatedTotal);
  const chartScale = chartLayout.clientWidth > 0
    ? document.querySelector("#budget-chart").getBoundingClientRect().width / width
    : 1;
  chartCenter.style.fontSize = `${parseFloat(summaryAmountStyle.fontSize) / chartScale}px`;
  chartCenter.style.fontWeight = summaryAmountStyle.fontWeight;
  chartCenter.style.letterSpacing = summaryAmountStyle.letterSpacing;
  const formattedTotal = centerCurrencyFormatter.format(total);
  const formattedRemaining = centerCurrencyFormatter.format(remaining);
  chartCenter.setAttribute(
    "aria-label",
    `Totalt fördelat: ${formattedTotal}. Återstår: ${formattedRemaining}`,
  );
  chartCenter.replaceChildren();

  function createCenterLine(text, className, size) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
    line.classList.add(className);
    line.setAttribute("x", String(centerX));
    line.setAttribute("font-size", String(size));
    line.textContent = text;
    return line;
  }

  const totalAmountSize = isSmallScreen
    ? Math.min(15, centerSizingRadius * 0.22)
    : parseFloat(summaryAmountStyle.fontSize) / chartScale;
  const remainingAmountSize = isSmallScreen
    ? Math.min(12, centerSizingRadius * 0.18)
    : Math.min(16, totalAmountSize * 0.72);
  const maxCenterTextWidth = centerSizingRadius * 0.92;
  const totalAmount = createCenterLine(
    formattedTotal,
    "chart-center-amount",
    totalAmountSize,
  );
  const remainingLine = createCenterLine(
    "Återstår: ",
    "chart-center-balance",
    remainingAmountSize,
  );
  const remainingAmount = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
  remainingAmount.classList.add("chart-center-amount");
  remainingAmount.textContent = formattedRemaining;
  remainingLine.append(remainingAmount);
  remainingLine.classList.toggle("is-negative", remaining < 0);
  chartCenter.append(totalAmount, remainingLine);

  const centerLines = [
    { line: totalAmount, preferredSize: totalAmountSize },
    { line: remainingLine, preferredSize: remainingAmountSize },
  ];

  function fitCenterLine(line, preferredSize) {
    line.setAttribute("y", "0");
    line.setAttribute("font-size", String(preferredSize));
    const textWidth = line.getBBox().width;
    const fittedSize = textWidth > maxCenterTextWidth
      ? preferredSize * maxCenterTextWidth / textWidth
      : preferredSize;
    line.setAttribute("font-size", String(fittedSize));
    return fittedSize;
  }

  const fittedSizes = centerLines.map(({ line, preferredSize }) => (
    fitCenterLine(line, preferredSize)
  ));
  fittedSizes[1] = Math.min(fittedSizes[1], fittedSizes[0] * 0.78);
  const sectionGap = (size) => size * 0.5;
  const maxCenterHeight = centerSizingRadius * 0.86;

  function layoutCenterText(scale) {
    centerLines.forEach(({ line }, index) => {
      line.setAttribute("font-size", String(fittedSizes[index] * scale));
      line.setAttribute("y", "0");
    });
    const lineMetrics = centerLines.map(({ line }) => {
      const bounds = line.getBBox();
      return { top: bounds.y, height: bounds.height };
    });
    const blockHeight = lineMetrics.reduce((height, metric) => height + metric.height, 0)
      + sectionGap(fittedSizes[0] * scale);
    let nextLineTop = centerY - blockHeight / 2;

    centerLines.forEach(({ line }, index) => {
      line.setAttribute("y", String(nextLineTop - lineMetrics[index].top));
      nextLineTop += lineMetrics[index].height + (index === 0 ? sectionGap(fittedSizes[0] * scale) : 0);
    });

    const bounds = centerLines.map(({ line }) => line.getBBox());
    const maxCornerDistance = Math.max(...bounds.flatMap((box) => [
      [box.x, box.y],
      [box.x + box.width, box.y],
      [box.x, box.y + box.height],
      [box.x + box.width, box.y + box.height],
    ].map(([x, y]) => Math.hypot(x - centerX, y - centerY))));

    return {
      fits: blockHeight <= maxCenterHeight && maxCornerDistance <= innerRadius - 0.5,
      blockHeight,
      maxCornerDistance,
    };
  }

  let scale = 1;
  let layout = layoutCenterText(scale);
  if (!layout.fits) {
    let lowerBound = 0;
    let upperBound = scale;
    for (let iteration = 0; iteration < 14; iteration += 1) {
      scale = (lowerBound + upperBound) / 2;
      layout = layoutCenterText(scale);
      if (layout.fits) lowerBound = scale;
      else upperBound = scale;
    }
    layoutCenterText(lowerBound);
  }

  let selectedDataLabelIndex = null;
  let hoveredDataLabelIndex = null;
  let focusedDataLabelIndex = null;
  function updateActiveDataLabel() {
    chartLabels.querySelectorAll(".chart-data-label.is-active").forEach((label) => {
      label.classList.remove("is-active");
    });
    const activeIndex = hoveredDataLabelIndex ?? focusedDataLabelIndex ?? selectedDataLabelIndex;
    if (activeIndex !== null) {
      chartLabels.querySelector(`[data-category-index="${activeIndex}"]`)?.classList.add("is-active");
    }
  }

  function drawLeader(entry, points) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    line.classList.add("chart-leader");
    line.setAttribute("points", points.map((point) => `${point.x},${point.y}`).join(" "));
    line.setAttribute("stroke", colorForCategory(entry.index));
    chartLeaders.append(line);
    return line;
  }

  const labelRecords = [];

  function drawLabel(entry, side, x, y, textAnchor) {
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.classList.add("chart-data-label");
    group.dataset.categoryIndex = String(entry.index);
    group.setAttribute(
      "aria-label",
      `${entry.category.name}: ${currencyFormatter.format(entry.category.amount)}`,
    );
    const firstLineY = y - ((entry.lines.length - 1) * lineHeight) / 2 + fontSize * 0.35;

    entry.lines.forEach((line, lineIndex) => {
      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.classList.add(`chart-label-${line.kind}`);
      text.setAttribute("x", String(x));
      text.setAttribute("y", String(firstLineY + lineIndex * lineHeight));
      text.setAttribute("font-size", String(fontSize));
      text.setAttribute("text-anchor", textAnchor);
      text.textContent = line.text;
      group.append(text);
    });

    chartLabels.append(group);
    let bounds = group.getBBox();
    let shiftX = 0;
    let shiftY = 0;

    if (side === "left" || side === "right") {
      const verticalOffset = Math.max(
        0,
        Math.abs(bounds.y + bounds.height / 2 - centerY) - bounds.height / 2,
      );
      const edgeDistance = Math.sqrt(
        Math.max(0, (outerRadius + sideLabelGap) ** 2 - verticalOffset ** 2),
      );
      const targetEdgeX = side === "left"
        ? centerX - edgeDistance
        : centerX + edgeDistance;
      const currentEdgeX = side === "left" ? bounds.x + bounds.width : bounds.x;
      shiftX = targetEdgeX - currentEdgeX;
    } else {
      const horizontalOffset = Math.max(
        0,
        Math.abs(bounds.x + bounds.width / 2 - centerX) - bounds.width / 2,
      );
      const edgeDistance = Math.sqrt(
        Math.max(0, (outerRadius + sideLabelGap) ** 2 - horizontalOffset ** 2),
      );
      const rowOffset = (entry.labelRow || 0) * labelRowGap;
      const targetEdgeY = side === "top"
        ? centerY - edgeDistance - rowOffset
        : centerY + edgeDistance + rowOffset;
      const currentEdgeY = side === "top" ? bounds.y + bounds.height : bounds.y;
      shiftY = targetEdgeY - currentEdgeY;
    }

    group.querySelectorAll("text").forEach((text) => {
      text.setAttribute("x", String(Number(text.getAttribute("x")) + shiftX));
      text.setAttribute("y", String(Number(text.getAttribute("y")) + shiftY));
    });
    bounds = group.getBBox();

    const clampX = bounds.x < padding
      ? padding - bounds.x
      : bounds.x + bounds.width > width - padding
        ? width - padding - bounds.x - bounds.width
        : 0;
    const clampY = bounds.y < padding
      ? padding - bounds.y
      : bounds.y + bounds.height > height - padding
        ? height - padding - bounds.y - bounds.height
        : 0;

    if (clampX || clampY) {
      group.querySelectorAll("text").forEach((text) => {
        text.setAttribute("x", String(Number(text.getAttribute("x")) + clampX));
        text.setAttribute("y", String(Number(text.getAttribute("y")) + clampY));
      });
      bounds = group.getBBox();
    }

    const lineEnd = side === "left"
      ? { x: bounds.x + bounds.width + 2, y: bounds.y + bounds.height / 2 }
      : side === "right"
        ? { x: bounds.x - 2, y: bounds.y + bounds.height / 2 }
        : side === "top"
          ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height + 2 }
          : { x: bounds.x + bounds.width / 2, y: bounds.y - 2 };
    const point = polarToCartesian(centerX, centerY, outerRadius + 2, entry.middleAngle);
    const sidePoint = polarToCartesian(centerX, centerY, outerRadius + 7, entry.middleAngle);
    const leader = drawLeader(entry, [point, sidePoint, lineEnd]);
    labelRecords.push({ group, leader, side });
  }

  const verticalEntries = {
    left: sideGroups.left.sort((left, right) => left.anchor.y - right.anchor.y),
    right: sideGroups.right.sort((left, right) => left.anchor.y - right.anchor.y),
  };
  const sideLabelGap = 10;

  Object.entries(verticalEntries).forEach(([side, sideEntries]) => {
    const top = padding + labelHeight * 1.5 + 6;
    const bottom = height - padding - labelHeight * 1.5 - 6;
    const yPositions = sideEntries.map((entry) => (
      Math.min(bottom, Math.max(top, centerY + entry.anchor.y * outerRadius))
    ));

    for (let position = 1; position < yPositions.length; position += 1) {
      const spacing = isSmallScreen
        ? (sideEntries[position - 1].labelHeight + sideEntries[position].labelHeight) / 2 + 6
        : labelHeight + 6;
      yPositions[position] = Math.max(yPositions[position], yPositions[position - 1] + spacing);
    }

    if (yPositions.length && yPositions[yPositions.length - 1] > bottom) {
      const overflow = yPositions[yPositions.length - 1] - bottom;
      yPositions.forEach((y, position) => {
        yPositions[position] = y - overflow;
      });
    }

    for (let position = yPositions.length - 2; position >= 0; position -= 1) {
      const spacing = isSmallScreen
        ? (sideEntries[position].labelHeight + sideEntries[position + 1].labelHeight) / 2 + 6
        : labelHeight + 6;
      yPositions[position] = Math.min(yPositions[position], yPositions[position + 1] - spacing);
    }

    if (yPositions.length && yPositions[0] < top) {
      const overflow = top - yPositions[0];
      yPositions.forEach((y, position) => {
        yPositions[position] = y + overflow;
      });
    }

    sideEntries.forEach((entry, position) => {
      const x = side === "left"
        ? centerX - outerRadius - sideLabelGap
        : centerX + outerRadius + sideLabelGap;
      const textAnchor = side === "left" ? "end" : "start";
      const y = yPositions[position];
      drawLabel(entry, side, x, y, textAnchor);
    });
  });

  [topEntries, bottomEntries].forEach((sideEntries, sideIndex) => {
    const side = sideIndex === 0 ? "top" : "bottom";
    sideEntries.forEach((entry, position) => {
      const x = topLabelPositions.get(entry);
      const y = side === "top" ? padding + labelHeight / 2 : height - padding - labelHeight / 2;
      drawLabel(entry, side, x, y, "middle");
    });
  });

  function moveLabel(record, shiftX, shiftY) {
    record.group.querySelectorAll("text").forEach((text) => {
      text.setAttribute("x", String(Number(text.getAttribute("x")) + shiftX));
      text.setAttribute("y", String(Number(text.getAttribute("y")) + shiftY));
    });

    const points = record.leader.getAttribute("points")
      .split(" ")
      .map((point) => point.split(",").map(Number));
    points[2][0] += shiftX;
    points[2][1] += shiftY;
    record.leader.setAttribute("points", points.map((point) => `${point[0]},${point[1]}`).join(" "));
  }

  for (let iteration = 0; iteration < labelRecords.length ** 2; iteration += 1) {
    let movedLabel = false;

    for (let firstIndex = 0; firstIndex < labelRecords.length && !movedLabel; firstIndex += 1) {
      const first = labelRecords[firstIndex];
      const firstBounds = first.group.getBBox();

      for (let secondIndex = firstIndex + 1; secondIndex < labelRecords.length; secondIndex += 1) {
        const second = labelRecords[secondIndex];
        const secondBounds = second.group.getBBox();
        const overlapX = Math.min(
          firstBounds.x + firstBounds.width,
          secondBounds.x + secondBounds.width,
        ) - Math.max(firstBounds.x, secondBounds.x);
        const overlapY = Math.min(
          firstBounds.y + firstBounds.height,
          secondBounds.y + secondBounds.height,
        ) - Math.max(firstBounds.y, secondBounds.y);

        if (overlapX <= 0 || overlapY <= 0) continue;

        const candidates = [first, second]
          .flatMap((record) => {
            const bounds = record.group.getBBox();
            const shiftX = record.side === "left"
              ? -(overlapX + 2)
              : record.side === "right"
                ? overlapX + 2
                : 0;
            const shiftY = record.side === "top"
              ? -(overlapY + 2)
              : record.side === "bottom"
                ? overlapY + 2
                : 0;
            const available = record.side === "left"
              ? bounds.x - padding
              : record.side === "right"
                ? width - padding - bounds.x - bounds.width
                : record.side === "top"
                  ? bounds.y - padding
                  : height - padding - bounds.y - bounds.height;
            const required = shiftX ? Math.abs(shiftX) : Math.abs(shiftY);
            const options = [{ record, shiftX, shiftY, available, required }];

            if (record.side === "top" || record.side === "bottom") {
              const other = record === first ? secondBounds : firstBounds;
              const direction = bounds.x + bounds.width / 2 < other.x + other.width / 2 ? -1 : 1;
              const horizontalShift = direction * (overlapX + 2);
              options.push({
                record,
                shiftX: horizontalShift,
                shiftY: 0,
                available: direction < 0
                  ? bounds.x - padding
                  : width - padding - bounds.x - bounds.width,
                required: Math.abs(horizontalShift),
              });
            }

            return options;
          })
          .filter((candidate) => candidate.available >= candidate.required)
          .sort((left, right) => left.required - right.required);
        const candidate = candidates[0];

        if (candidate) {
          moveLabel(candidate.record, candidate.shiftX, candidate.shiftY);
          movedLabel = true;
          break;
        }
      }
    }

    if (!movedLabel) break;
  }

  entries.forEach((entry) => {
    const { category, index, percentage, startAngle, endAngle } = entry;
    const color = colorForCategory(index);
    const slice = document.createElementNS("http://www.w3.org/2000/svg", entries.length === 1 ? "circle" : "path");

    if (entries.length === 1) {
      slice.setAttribute("cx", String(centerX));
      slice.setAttribute("cy", String(centerY));
      slice.setAttribute("r", String((outerRadius + innerRadius) / 2));
      slice.setAttribute("fill", "none");
      slice.setAttribute("stroke", color);
      slice.setAttribute("stroke-width", String(outerRadius - innerRadius));
    } else {
      slice.setAttribute(
        "d",
        createSlicePath(centerX, centerY, outerRadius, startAngle, endAngle, innerRadius),
      );
      slice.setAttribute("fill", color);
      slice.setAttribute("stroke", "#ffffff");
      slice.setAttribute("stroke-width", String(Math.max(0.75, outerRadius * 0.015)));
    }

    slice.classList.add("chart-slice");
    slice.setAttribute("tabindex", "0");
    slice.setAttribute("role", "button");
    const amountText = currencyFormatter.format(category.amount);
    const percentageText = chartPercentageFormatter.format(percentage);
    slice.setAttribute(
      "aria-label",
      `${category.name}: ${amountText}, ${percentageText} %`,
    );
    const tooltip = document.createElementNS("http://www.w3.org/2000/svg", "title");
    tooltip.textContent = `${category.name}: ${amountText} (${percentageText} %)`;
    slice.append(tooltip);
    slice.addEventListener("pointerenter", () => {
      hoveredDataLabelIndex = index;
      updateActiveDataLabel();
    });
    slice.addEventListener("pointerleave", () => {
      if (hoveredDataLabelIndex !== index) return;
      hoveredDataLabelIndex = null;
      updateActiveDataLabel();
    });
    slice.addEventListener("focus", () => {
      focusedDataLabelIndex = index;
      updateActiveDataLabel();
    });
    slice.addEventListener("blur", () => {
      if (focusedDataLabelIndex !== index) return;
      focusedDataLabelIndex = null;
      updateActiveDataLabel();
    });
    slice.addEventListener("click", () => {
      selectedDataLabelIndex = index;
      updateActiveDataLabel();
    });
    slice.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectedDataLabelIndex = index;
        updateActiveDataLabel();
      }
    });
    chartSlices.append(slice);
  });
}

function updateBudget() {
  const allocated = categories.reduce((total, category) => total + category.amount, 0);
  const remaining = currentAccountBalance - allocated;

  allocatedTotal.textContent = currencyFormatter.format(allocated);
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
    accountBalance: isValidAmount(currentAccountBalance) ? currentAccountBalance : 0,
    accountExpression: currentAccountExpression,
    categories: categories.map(({ name, amount, icon, expression }) => ({
      name,
      amount,
      icon,
      ...(expression ? { expression } : {}),
    })),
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
      && (category.expression === undefined || typeof category.expression === "string")
    ));
  const isValidAccountExpression = snapshot.accountExpression === undefined
    || snapshot.accountExpression === null
    || typeof snapshot.accountExpression === "string";
  if (!isValidSnapshot || !isValidAccountExpression) throw new Error("Molnbudgeten har ett ogiltigt format.");

  currentAccountBalance = snapshot.accountBalance;
  currentAccountExpression = snapshot.accountExpression || null;
  setAccountBalanceInputValue(currentAccountBalance);
  categories = snapshot.categories.map((category) => ({
    name: category.name.trim(),
    amount: category.amount,
    icon: typeof category.icon === "string" ? category.icon : "•",
    ...(typeof category.expression === "string" ? { expression: category.expression } : {}),
  }));
  renderCategories();
  updateBudget();
  saveBudget();
}

function renderCategories() {
  categoryList.replaceChildren();

  const sortedCategories = categories
    .map((category, index) => ({ category, index }))
    .sort(compareCategories);
  for (const { category, index } of sortedCategories) {
    const row = document.createElement("div");
    row.className = "category-row";
    row.dataset.categoryIndex = String(index);

    const nameGroup = document.createElement("div");
    nameGroup.className = "category-name";

    const iconInput = document.createElement("input");
    iconInput.className = "category-icon category-icon-input";
    iconInput.type = "text";
    iconInput.inputMode = "text";
    iconInput.value = category.icon;
    iconInput.setAttribute("aria-label", `Symbol för ${category.name}`);
    iconInput.autocomplete = "off";
    iconInput.spellcheck = false;

    const nameInput = document.createElement("input");
    nameInput.className = "category-name-input";
    nameInput.type = "text";
    nameInput.maxLength = 60;
    nameInput.value = category.name;
    nameInput.setAttribute("aria-label", `${category.name}, kategorinamn`);

    const amountField = document.createElement("span");
    amountField.className = "amount-field";

    const amountInput = document.createElement("input");
    amountInput.type = "text";
    amountInput.inputMode = "text";
    amountInput.value = editableAmountFormatter.format(category.amount);
    amountInput.setAttribute("aria-label", `${category.name}, kronor`);

    const currency = document.createElement("span");
    currency.textContent = "kr";

    const removeButton = document.createElement("button");
    removeButton.className = "remove-category";
    removeButton.type = "button";
    removeButton.textContent = "×";
    removeButton.setAttribute("aria-label", `Ta bort ${category.name}`);
    removeButton.title = `Ta bort ${category.name}`;

    nameGroup.append(iconInput, nameInput);
    amountField.append(amountInput, currency);
    row.append(nameGroup, amountField, removeButton);
    categoryList.append(row);

    nameInput.addEventListener("input", () => {
      const name = nameInput.value.trim();
      if (name.length === 0) return;

      category.name = name;
      nameInput.setAttribute("aria-label", `${name}, kategorinamn`);
      iconInput.setAttribute("aria-label", `Symbol för ${name}`);
      amountInput.setAttribute("aria-label", `${name}, kronor`);
      removeButton.setAttribute("aria-label", `Ta bort ${name}`);
      removeButton.title = `Ta bort ${name}`;
      handleBudgetChange();
    });
    nameInput.addEventListener("blur", () => {
      nameInput.value = category.name;
      sortCategoryRows();
    });
    const commitIcon = () => {
      const icon = iconInput.value.trim() || "•";
      iconInput.value = icon;
      if (icon === category.icon) return;
      category.icon = icon;
      handleBudgetChange();
    };
    iconInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      iconInput.blur();
    });
    iconInput.addEventListener("blur", commitIcon);
    amountInput.addEventListener("input", () => {
      amountInput.setCustomValidity("");
      amountInput.removeAttribute("aria-invalid");
    });
    const commitAmount = () => commitAmountInput(amountInput, category.amount, category.expression, (amount, expression) => {
      category.amount = amount;
      if (expression) category.expression = expression;
      else delete category.expression;
      handleBudgetChange();
    });
    amountInput.addEventListener("focus", () => {
      if (category.expression) amountInput.value = category.expression;
    });
    amountInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      amountInput.blur();
    });
    amountInput.addEventListener("blur", () => {
      if (commitAmount()) sortCategoryRows();
    });
    removeButton.addEventListener("click", () => {
      const confirmed = window.confirm(`Vill du ta bort kategorin "${category.name}"?`);
      if (!confirmed) return;

      categories.splice(index, 1);
      renderCategories();
      handleBudgetChange();
    });
  }
}

function compareCategories(left, right) {
  const amountDifference = right.category.amount - left.category.amount;
  return amountDifference || categoryCollator.compare(left.category.name, right.category.name) || left.index - right.index;
}

function sortCategoryRows() {
  const rows = new Map(Array.from(categoryList.children, (row) => [Number(row.dataset.categoryIndex), row]));
  categories
    .map((category, index) => ({ category, index }))
    .sort(compareCategories)
    .forEach(({ index }) => {
      const row = rows.get(index);
      if (row) categoryList.append(row);
    });
}

addCategoryButton.addEventListener("click", () => {
  categoryForm.reset();
  newCategoryIcon.value = "";
  newCategoryAmount.value = "0";
  newCategoryAmount.setCustomValidity("");
  newCategoryName.setCustomValidity("");
  categoryDialog.showModal();
});

newCategoryName.addEventListener("input", () => {
  newCategoryName.setCustomValidity("");
});

categoryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = newCategoryName.value.trim();
  let amount;

  if (name.length === 0) {
    newCategoryName.setCustomValidity("Ange ett namn för kategorin.");
    newCategoryName.reportValidity();
    return;
  }
  try {
    amount = parseAmountExpression(newCategoryAmount.value);
    newCategoryAmount.setCustomValidity("");
  } catch (error) {
    newCategoryAmount.setCustomValidity(error.message);
    newCategoryAmount.reportValidity();
    return;
  }

  const expression = newCategoryAmount.value.trim();
  categories.push({
    name,
    amount,
    icon: newCategoryIcon.value.trim() || "•",
    ...(isMathematicalExpression(expression) ? { expression } : {}),
  });
  categoryDialog.close();
  renderCategories();
  handleBudgetChange();
});

cancelCategoryButton.addEventListener("click", () => categoryDialog.close());
accountBalanceInput.addEventListener("input", () => {
  updateAccountBalanceInputSize();
  accountBalanceInput.setCustomValidity("");
  accountBalanceInput.removeAttribute("aria-invalid");
});
const commitAccountBalance = () => {
  const committed = commitAmountInput(
    accountBalanceInput,
    currentAccountBalance,
    currentAccountExpression,
    (amount, expression) => {
      currentAccountBalance = amount;
      currentAccountExpression = expression;
      setAccountBalanceInputValue(amount);
      handleBudgetChange();
    },
  );
  updateAccountBalanceInputSize();
  return committed;
};
accountBalanceInput.addEventListener("focus", () => {
  if (currentAccountExpression) {
    accountBalanceInput.value = currentAccountExpression;
    updateAccountBalanceInputSize();
  }
});
accountBalanceInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  accountBalanceInput.blur();
});
accountBalanceInput.addEventListener("blur", commitAccountBalance);

newCategoryAmount.addEventListener("input", () => {
  newCategoryAmount.setCustomValidity("");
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
updateAccountBalanceInputSize();
renderCategories();
updateBudget();
function updateChartSize() {
  window.requestAnimationFrame(() => {
    const width = Math.max(chartLayout.clientWidth, 280);
    if (width !== lastChartWidth) updateBudget();
  });
}

window.addEventListener("resize", updateChartSize);
if ("ResizeObserver" in window) {
  new ResizeObserver(updateChartSize).observe(chartLayout);
}
