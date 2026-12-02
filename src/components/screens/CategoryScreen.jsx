import { CATEGORIES } from "../../data/categories.js";
import { CategoryIcon } from "../CategoryIcon.jsx";
import { ChevronCue } from "../Header.jsx";

export function CategoryScreen({
  selectedCategory,
  onSelectCategory,
  onContinue,
}) {
  const handleKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % CATEGORIES.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + CATEGORIES.length) % CATEGORIES.length;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      onSelectCategory(CATEGORIES[nextIndex].id);
      const targetBtn = document.querySelector(
        `[data-category-id="${CATEGORIES[nextIndex].id}"]`
      );
      targetBtn?.focus();
    }
  };

  return (
    <section className="screen screen-categories" aria-labelledby="category-title">
      <div className="screen-head">
        <h1 id="category-title" className="section-title">
          Choose a Category
        </h1>
      </div>

      <div
        className="category-grid"
        role="radiogroup"
        aria-labelledby="category-title"
      >
        {CATEGORIES.map((category, index) => {
          const isSelected = selectedCategory === category.id;
          return (
            <button
              key={category.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              data-category-id={category.id}
              className={`category-tile ${isSelected ? "is-selected" : ""}`}
              onClick={() => onSelectCategory(category.id)}
              onKeyDown={(e) => handleKeyDown(e, index)}
            >
              <span className="category-icon-wrap">
                <CategoryIcon id={category.id} />
              </span>
              <span className="category-label">{category.label}</span>
              {isSelected && (
                <span className="category-check" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M3.5 8.5L6.5 11.5L12.5 5"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="screen-footer-cta">
        <button
          type="button"
          className="btn-primary btn-lg"
          onClick={onContinue}
        >
          <span>Continue</span>
          <ChevronCue direction="right" />
        </button>
      </div>
    </section>
  );
}
