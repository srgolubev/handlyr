import { CLAUDE_MODELS, parseModel, type AiModel } from '@/lib/admin/aiModels';
import type { ChatgptModel } from '@/lib/admin/chatgpt';

export default function ModelSelect({ id, label, value, models, disabled, onChange }: {
  id: string;
  label: string;
  value: AiModel;
  models: ChatgptModel[];
  disabled: boolean;
  onChange: (model: AiModel) => void;
}) {
  // The chosen model stays in the list even when ChatGPT didn't name it now.
  const missing = value.provider === 'chatgpt' && !models.some((m) => m.id === value.model);
  const plan = missing ? [...models, { id: value.model, name: value.model }] : models;
  return (
    <div className="mt-3">
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      <select
        id={id} disabled={disabled} value={`${value.provider}/${value.model}`}
        onChange={(e) => {
          const [provider, model] = e.target.value.split('/');
          const next = parseModel({ provider, model });
          if (next) onChange(next);
        }}
        className="mt-1 min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base"
      >
        <optgroup label="Claude, платный ключ">
          {CLAUDE_MODELS.map((m) => <option key={m.id} value={`claude/${m.id}`}>{m.name}, {m.price}</option>)}
        </optgroup>
        {plan.length > 0 && (
          <optgroup label="ChatGPT, ваша подписка">
            {plan.map((m) => <option key={m.id} value={`chatgpt/${m.id}`}>{m.name}</option>)}
          </optgroup>
        )}
      </select>
    </div>
  );
}
