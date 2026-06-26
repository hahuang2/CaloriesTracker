import { useState } from 'react';
import { apiClient, FoodItem, ParsedMeal } from '../api/client';
import { useDashboardRefresh } from '../contexts/DashboardContext';

interface ParsedMealDisplayProps {
  parsedMeal: ParsedMeal;
  onDismiss: () => void;
}

export function ParsedMealDisplay({ parsedMeal, onDismiss }: ParsedMealDisplayProps) {
  const [items, setItems] = useState<FoodItem[]>(parsedMeal.items);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const { triggerRefresh } = useDashboardRefresh();

  if (parsedMeal.items.length === 0) {
    return (
      <div role="status" aria-label="No food items found">
        <p>Couldn't identify any food items. Try rephrasing your description.</p>
        <button type="button" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    );
  }

  function handleEdit(index: number) {
    setEditingIndex(index);
  }

  function handleItemChange(index: number, field: keyof FoodItem, value: string) {
    setItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index] };
      if (field === 'name' || field === 'dataSource') {
        (item as Record<string, unknown>)[field] = value;
      } else {
        const num = parseFloat(value);
        (item as Record<string, unknown>)[field] = isNaN(num) ? 0 : num;
      }
      // Mark as user-edited
      item.dataSource = 'ai_estimated';
      updated[index] = item;
      return updated;
    });
  }

  function handleDoneEditing() {
    setEditingIndex(null);
  }

  async function handleSaveAsCustom(index: number) {
    const item = items[index];
    try {
      await apiClient.saveCustomFood({
        name: item.name,
        calories: item.calories,
        protein: item.protein,
        carbohydrates: item.carbohydrates,
        fat: item.fat,
      });
      // Show brief confirmation
      const el = document.querySelector(`[data-saved-index="${index}"]`);
      if (el) {
        el.textContent = '✓ Saved!';
        setTimeout(() => { el.textContent = '💾 Save for next time'; }, 2000);
      }
    } catch {
      // silently fail
    }
  }

  function handleRemoveItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleConfirm() {
    if (items.length === 0) return;
    setSaving(true);
    setSaveError(null);

    try {
      await apiClient.saveMeal({
        items,
        timestamp: new Date().toISOString(),
      });
      triggerRefresh();
      onDismiss();
    } catch (err: unknown) {
      const message =
        err && typeof err === 'object' && 'error' in err
          ? (err as { error: { message?: string } }).error?.message || 'Failed to save meal'
          : err instanceof Error
            ? err.message
            : 'Failed to save meal';
      setSaveError(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div aria-label="Parsed meal results" className="parsed-meal-display">
      <div className="parsed-meal-display__header">
        <h3>Parsed Results</h3>
        <p className="parsed-meal-display__hint">Not accurate? Click ✏️ to edit values before saving.</p>
      </div>

      <table>
        <thead>
          <tr>
            <th>Food Item</th>
            <th>Calories</th>
            <th>Protein (g)</th>
            <th>Carbs (g)</th>
            <th>Fat (g)</th>
            <th>Source</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={index}>
              {editingIndex === index ? (
                <>
                  <td>
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) => handleItemChange(index, 'name', e.target.value)}
                      className="parsed-meal-display__input parsed-meal-display__input--name"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      value={item.calories}
                      onChange={(e) => handleItemChange(index, 'calories', e.target.value)}
                      className="parsed-meal-display__input"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.1"
                      value={item.protein}
                      onChange={(e) => handleItemChange(index, 'protein', e.target.value)}
                      className="parsed-meal-display__input"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.1"
                      value={item.carbohydrates}
                      onChange={(e) => handleItemChange(index, 'carbohydrates', e.target.value)}
                      className="parsed-meal-display__input"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.1"
                      value={item.fat}
                      onChange={(e) => handleItemChange(index, 'fat', e.target.value)}
                      className="parsed-meal-display__input"
                    />
                  </td>
                  <td>
                    <span className="badge badge-user">✍ Edited</span>
                  </td>
                  <td>
                    <button className="parsed-meal-display__done-btn" onClick={handleDoneEditing} title="Done editing">
                      ✓
                    </button>
                    <button
                      className="parsed-meal-display__save-custom-btn"
                      onClick={() => handleSaveAsCustom(index)}
                      data-saved-index={index}
                      title="Save these values for next time"
                    >
                      💾 Save for next time
                    </button>
                  </td>
                </>
              ) : (
                <>
                  <td>{item.name}</td>
                  <td>{item.calories}</td>
                  <td>{item.protein}</td>
                  <td>{item.carbohydrates}</td>
                  <td>{item.fat}</td>
                  <td>
                    <DataSourceBadge dataSource={item.dataSource} />
                  </td>
                  <td className="parsed-meal-display__actions">
                    <button className="parsed-meal-display__edit-btn" onClick={() => handleEdit(index)} title="Edit values">
                      ✏️
                    </button>
                    <button className="parsed-meal-display__remove-btn" onClick={() => handleRemoveItem(index)} title="Remove item">
                      ✕
                    </button>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {saveError && (
        <div role="alert" className="error-message">
          {saveError}
        </div>
      )}

      <div className="parsed-meal-display__buttons">
        <button type="button" className="btn-primary" onClick={handleConfirm} disabled={saving || items.length === 0}>
          {saving ? 'Saving...' : 'Confirm & Save'}
        </button>
        <button type="button" className="btn-secondary" onClick={onDismiss} disabled={saving}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

function DataSourceBadge({ dataSource }: { dataSource: FoodItem['dataSource'] }) {
  if (dataSource === 'usda_verified') {
    return (
      <span className="badge badge-usda" aria-label="USDA Verified">
        ✓ USDA
      </span>
    );
  }

  if (dataSource === ('user_custom' as FoodItem['dataSource'])) {
    return (
      <span className="badge badge-user" aria-label="Custom saved">
        ⭐ Custom
      </span>
    );
  }

  return (
    <span className="badge badge-ai" aria-label="AI Estimated">
      ⚡ AI
    </span>
  );
}

export default ParsedMealDisplay;
