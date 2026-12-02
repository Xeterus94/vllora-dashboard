import { type FormEvent } from 'react';
import {
  projectTypeLabels,
  projectTypes,
  type HubClient,
  type ProjectType,
} from '../../shared/hub';
import { hubApi } from '../lib/hub-api';
import { Button, Field, Panel, fieldClass } from './ui';

// Provisioning and editing are the same form: a domain cannot change after
// creation (the licence and the SSO link are bound to it), so that one field is
// read-only in edit mode and everything else is symmetric.
export function ClientForm({
  client,
  close,
  onSaved,
  run,
}: {
  client: HubClient | null;
  close: () => void;
  onSaved: (license?: string, domain?: string) => void;
  run: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const input: Record<string, unknown> = {
      company_name: fields.get('company_name'),
      cui: fields.get('cui'),
      reg_com: fields.get('reg_com'),
      address: fields.get('address'),
      contact_name: fields.get('contact_name'),
      contact_email: fields.get('contact_email'),
      project_type: fields.get('project_type') as ProjectType,
      monthly_fee: Number(fields.get('monthly_fee') ?? 0),
      billing_day: Number(fields.get('billing_day') ?? 1),
    };
    if (!client)
      input.store_domain = String(fields.get('store_domain') ?? '')
        .trim()
        .toLowerCase();
    void run(async () => {
      if (client) {
        const result = await hubApi.updateClient(client.id, input);
        onSaved();
        return `Clientul ${result.client.company_name} a fost actualizat.`;
      }
      const result = await hubApi.createClient(input);
      // The one-time licence is shown by the caller, above the table, so it
      // survives this form closing.
      onSaved(result.license_key, result.client.store_domain);
      return `Clientul ${result.client.company_name} a fost creat.`;
    });
  };

  return (
    <Panel
      className="waas-fade-up"
      title={client ? `Editează ${client.company_name}` : 'Provisionează un site WaaS'}
      description={
        client
          ? 'Domeniul rămâne neschimbat: licența și linkul SSO sunt legate de el.'
          : 'Licența se generează automat și se afișează o singură dată.'
      }
      actions={<Button tone="ghost" onClick={close}>Închide</Button>}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Nume firmă">
            <input
              name="company_name"
              defaultValue={client?.company_name ?? ''}
              maxLength={160}
              required
              className={fieldClass}
              placeholder="Grădina Verde SRL"
            />
          </Field>
          <Field
            label="Domeniu"
            hint={
              client
                ? 'Domeniul nu se poate schimba după creare.'
                : 'Hostname-ul exact, fără https:// sau /.'
            }
          >
            <input
              name="store_domain"
              defaultValue={client?.store_domain ?? ''}
              maxLength={253}
              required
              disabled={Boolean(client)}
              pattern="[a-z0-9.-]+"
              className={fieldClass}
              placeholder="gradinaverde.ro"
            />
          </Field>
          <Field label="Blueprint WaaS">
            <select
              name="project_type"
              defaultValue={client?.project_type ?? 'prezentare'}
              className={fieldClass}
            >
              {projectTypes.map((type) => (
                <option key={type} value={type}>
                  {projectTypeLabels[type]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="CUI">
            <input name="cui" defaultValue={client?.cui ?? ''} maxLength={24} className={fieldClass} />
          </Field>
          <Field label="Nr. Registrul Comerțului">
            <input
              name="reg_com"
              defaultValue={client?.reg_com ?? ''}
              maxLength={40}
              className={fieldClass}
            />
          </Field>
          <Field label="Adresă">
            <input
              name="address"
              defaultValue={client?.address ?? ''}
              maxLength={240}
              className={fieldClass}
            />
          </Field>
          <Field label="Persoană de contact">
            <input
              name="contact_name"
              defaultValue={client?.contact_name ?? ''}
              maxLength={120}
              className={fieldClass}
            />
          </Field>
          <Field label="Email contact">
            <input
              name="contact_email"
              type="email"
              defaultValue={client?.contact_email ?? ''}
              maxLength={254}
              className={fieldClass}
              placeholder="office@exemplu.ro"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tarif lunar (RON)">
              <input
                name="monthly_fee"
                type="number"
                min={0}
                step="0.01"
                defaultValue={client?.monthly_fee ?? 0}
                className={fieldClass}
              />
            </Field>
            <Field label="Ziua facturării">
              <input
                name="billing_day"
                type="number"
                min={1}
                max={28}
                defaultValue={client?.billing_day ?? 1}
                className={fieldClass}
              />
            </Field>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <Button tone="primary" type="submit">
            {client ? 'Salvează modificările' : 'Creează clientul & licența'}
          </Button>
          <Button tone="ghost" onClick={close}>
            Anulează
          </Button>
        </div>
      </form>
    </Panel>
  );
}
