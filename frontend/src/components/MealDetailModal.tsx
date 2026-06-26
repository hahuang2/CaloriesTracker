import { useState } from 'react';
import { apiClient, FoodItem, MealEntry } from '../api/client';
import { useDashboardRefresh } from '../contexts/DashboardContext';

interface MealDetailModalProps {
  meal: MealEntry;
  onClose: () => void;
  onUpdated: () => void;
}

export function MealDetailModal({ meal, onClose, onUpdated }: MealDetailModalProps) {
  const [editing, setEditing] = useState(false);
  const [editItems, setEditItems] = useState<FoodItem[]>(meal.items);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { triggerRefresh } = useDashboardRefresh();

  function handleEditField(index: number, field: keyof FoodItem, value: string) {
    setEditItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index] };
      if (field === 'name' || field === 'dataSource') {
        (item as Record<string, unknown>)[field] = value;
      } else {
        const numVal = parseFloat(value);
        (item as Record<string, unknown>)[field] = isNaN(numVal) ? 0 : numVal;
      }
      updated[index] = item;
      return updated;
    });
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await apiClient.updateMeal(meal.id, { items: editItems });
      triggerRefresh();
      setEditing(false);
      onUpdated();
    } catch (err: unknown) {
      const message = extractErrorMessage(err, 'Failed to update meal');
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      await apiClient.deleteMeal(meal.id);
      triggerRefresh();
      onUpdated();
      onClose();
    } catch (err: unknown) {
      const message = extractErrorMessage(err, 'Failed to delete meal');
      setError(message);
      setShowDeleteConfirm(false);
    } finally {
      setDeleting(false);
    }
  }

  function handleCancelEdit() {
    setEditItems(meal.items);
    setEditing(false);
    setError(null);
  }

  return (
    <div className="modal-overlay" role="dialog" aria-label="Meal details">
      <div className="modal-content">
        <div className="modal-header">
          <h2>Meal Details</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="close-button"
          >
            ✕
          </button>
        </div>

        <p className="meal-timestamp">
          {new Date(meal.timestamp).toLocaleString()}
        </p>

        {error && (
          <div role="alert" className="error-message">
            {error}
          </div>
        )}

        <table aria-label="Food items">
          <thead>
            <tr>
              <th>Food Item</th>
              <th>Calories (kcal)</th>
              <th>Protein (g)</th>
              <th>Carbs (g)</th>
              <th>Fat (g)</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {(editing ? editItems : meal.items).map((item, index) => (
              <tr key={index}>
                <td>
                  {editing ? (
                    <input
                      type="text"
                      value={editItems[index].name}
                      onChange={(e) => handleEditField(index, 'name', e.target.value)}
                      aria-label={`Food name ${index + 1}`}
                    />
                  ) : (
                    item.name
                  )}
                </td>
                <td>
                  {editing ? (
                    <input
                      type="number"
                      value={editItems[index].calories}
                      onChange={(e) => handleEditField(index, 'calories', e.target.value)}
                      aria-label={`Calories ${index + 1}`}
                    />
                  ) : (
                    item.calories
                  )}
                </td>
                <td>
                  {editing ? (
                    <input
                      type="number"
                      step="0.1"
                      value={editItems[index].protein}
                      onChange={(e) => handleEditField(index, 'protein', e.target.value)}
                      aria-label={`Protein ${index + 1}`}
                    />
                  ) : (
                    item.protein
                  )}
                </td>
                <td>
                  {editing ? (
                    <input
                      type="number"
                      step="0.1"
                      value={editItems[index].carbohydrates}
                      onChange={(e) => handleEditField(index, 'carbohydrates', e.target.value)}
                      aria-label={`Carbs ${index + 1}`}
                    />
                  ) : (
                    item.carbohydrates
                  )}
                </td>
                <td>
                  {editing ? (
                    <input
                      type="number"
                      step="0.1"
                      value={editItems[index].fat}
                      onChange={(e) => handleEditField(index, 'fat', e.target.value)}
                      aria-label={`Fat ${index + 1}`}
                    />
                  ) : (
                    item.fat
                  )}
                </td>
                <td>
                  <DataSourceBadge dataSource={item.dataSource} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="modal-actions">
          {editing ? (
            <>
              <button type="button" onClick={handleSave} disabled={saving}>
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button type="button" onClick={handleCancelEdit} disabled={saving}>
                Cancel
              </button>
            </>
          ) : showDeleteConfirm ? (
            <div role="alert" aria-label="Delete confirmation">
              <p>Are you sure you want to delete this meal?</p>
              <button type="button" onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
              <button type="button" onClick={() => setShowDeleteConfirm(false)} disabled={deleting}>
                Cancel
              </button>
            </div>
          ) : (
            <>
              <button type="button" onClick={() => setEditing(true)}>
                Edit
              </button>
              <button type="button" onClick={() => setShowDeleteConfirm(true)}>
                Delete
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function DataSourceBadge({ dataSource }: { dataSource: FoodItem['dataSource'] }) {
  if (dataSource === 'usda_verified') {
    return (
      <span className="badge badge-usda" aria-label="USDA Verified">
        ✓ USDA Verified
      </span>
    );
  }

  return (
    <span className="badge badge-ai" aria-label="AI Estimated">
      ⚡ AI Estimated
    </span>
  );
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'error' in err) {
    const errObj = err as { error: { message?: string } };
    return errObj.error?.message || fallback;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export default MealDetailModal;
