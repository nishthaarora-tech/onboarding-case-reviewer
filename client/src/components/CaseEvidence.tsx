import type { CaseData } from '@onboarding/shared';
import { readable } from '../labels.ts';

type Value = string | number | null;

function Facts({ title, facts }: { title: string; facts: Record<string, Value> }) {
  return (
    <section>
      <h4>{title}</h4>
      <dl>
        {Object.entries(facts).map(([name, value]) => (
          <div key={name}>
            <dt>{readable(name)}</dt>
            <dd>{value ?? <em>Not provided</em>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const tidy = (value: string | null) => value && readable(value);

function formatAddress(address: CaseData['address']): string | null {
  return address && [address.line1, address.city, address.postcode, address.country].join(', ');
}

export function CaseEvidence({ data }: { data: CaseData }) {
  const { sanctions, politicalExposure, adverseMedia, countryRisk } = data.riskIndicators;
  return (
    <>
      <div className="facts">
        <Facts title="Customer" facts={{ ...data.customer, address: formatAddress(data.address) }} />
        <Facts title="Identity" facts={{ ...data.identity, idType: tidy(data.identity.idType) }} />
        <Facts
          title="Employment"
          facts={{ ...data.employment, status: tidy(data.employment.status) }}
        />
        <Facts
          title="Risk indicators"
          facts={{
            sanctions: readable(sanctions),
            politicalExposure: readable(politicalExposure),
            badPress: readable(adverseMedia),
            countryRisk: readable(countryRisk),
            expectedMonthlyDeposits: data.riskIndicators.expectedMonthlyDeposits,
          }}
        />
      </div>
      <h4>Documents</h4>
      {data.documents.length === 0 ? (
        <p>No documents provided.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Document</th>
                <th scope="col">Name shown</th>
                <th scope="col">Date of birth</th>
                <th scope="col">ID number</th>
                <th scope="col">Address</th>
                <th scope="col">Expires</th>
              </tr>
            </thead>
            <tbody>
              {data.documents.map((doc) => (
                <tr key={doc.id}>
                  <th scope="row">{readable(doc.type)}</th>
                  <td>{doc.holderName ?? '–'}</td>
                  <td>{doc.dateOfBirth ?? '–'}</td>
                  <td>{doc.idNumber ?? '–'}</td>
                  <td>{formatAddress(doc.address) ?? '–'}</td>
                  <td>{doc.expiryDate ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
