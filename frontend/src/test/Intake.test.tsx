import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { FieldList } from '../components/intake/FieldList'
import { DocumentView } from '../components/intake/DocumentView'
import { Composer } from '../components/intake/Composer'
import { ToastProvider } from '../contexts/ToastContext'
import type { FieldResult, GeneratedDocument } from '../types'

const fields: FieldResult[] = [
  { key: 'patient_name', label: 'Patient name', section: 'Patient', type: 'TEXT', required: true, status: 'EXTRACTED', value: 'Ravi Kumar', evidence: 'Patient Ravi Kumar' },
  { key: 'sex', label: 'Sex', section: 'Patient', type: 'ENUM', required: true, status: 'INFERRED', value: 'male', note: 'From "he".' },
  { key: 'patient_id', label: 'Patient ID', section: 'Patient', type: 'TEXT', required: true, status: 'MISSING' },
  {
    key: 'medications', label: 'Medications', section: 'Medications', type: 'OBJECT_LIST', required: false, status: 'INFERRED',
    items: [{
      status: 'INFERRED',
      fields: [
        { key: 'medications[1].name', label: 'Name', section: 'Medications', type: 'TEXT', required: true, status: 'EXTRACTED', value: 'metformin' },
        { key: 'medications[1].dose', label: 'Dose', section: 'Medications', type: 'TEXT', required: true, status: 'MISSING' },
      ],
    }],
  },
]

describe('FieldList', () => {
  it('shows each key with its status, quote and note', () => {
    render(<FieldList fields={fields} />)
    const name = screen.getByTestId('field-patient_name')
    expect(within(name).getByText('Ravi Kumar')).toBeInTheDocument()
    expect(within(name).getByText('Extracted')).toBeInTheDocument()
    expect(within(name).getByText('Patient Ravi Kumar')).toBeInTheDocument()
    expect(within(screen.getByTestId('field-sex')).getByText('From "he".')).toBeInTheDocument()
    expect(within(screen.getByTestId('field-patient_id')).getByText('Missing')).toBeInTheDocument()
    expect(within(screen.getByTestId('field-medications')).getByText('metformin')).toBeInTheDocument()
  })

  it('filters by status', () => {
    render(<FieldList fields={fields} />)
    fireEvent.click(screen.getByRole('button', { name: 'Missing (1)' }))
    expect(screen.getByTestId('field-patient_id')).toBeInTheDocument()
    expect(screen.queryByTestId('field-patient_name')).not.toBeInTheDocument()
  })
})

describe('DocumentView', () => {
  it('renders SOAP sections and marks inferred lines', () => {
    const doc: GeneratedDocument = {
      type: 'SOAP_NOTE', title: 'SOAP note', text: 'SOAP NOTE',
      sections: [
        { key: 'S', heading: 'Subjective', lines: [{ label: 'Chief complaint', text: 'chest pain', status: 'EXTRACTED', sourceKeys: ['chief_complaint'] }] },
        { key: 'O', heading: 'Objective', lines: [{ label: 'Blood pressure', text: '150/95 mmHg', status: 'INFERRED', sourceKeys: [] }] },
        { key: 'A', heading: 'Assessment', lines: [{ label: 'Diagnosis', text: 'Not documented', status: 'MISSING', sourceKeys: ['diagnosis'] }] },
      ],
    }
    render(<ToastProvider><DocumentView doc={doc} filename="soap" /></ToastProvider>)
    expect(screen.getByText('Subjective')).toBeInTheDocument()
    expect(screen.getByText('150/95 mmHg').closest('li')).toHaveTextContent('inferred')
    expect(screen.getByText('Not documented').closest('li')).toHaveAttribute('title', 'Not in the input')
  })
})

describe('Composer', () => {
  it('submits typed text as TEXT and clears on success', async () => {
    const onSubmit = vi.fn().mockResolvedValue(true)
    render(<Composer placeholder="p" submitLabel="Extract" busy={false} maxChars={100} serverTranscription={false} transcribe={vi.fn()} onSubmit={onSubmit} />)
    const box = screen.getByLabelText('Input text')
    fireEvent.change(box, { target: { value: '  45 year old male  ' } })
    fireEvent.click(screen.getByRole('button', { name: /Extract/ }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('45 year old male', 'TEXT'))
    await waitFor(() => expect(box).toHaveValue(''))
  })

  it('blocks over-long input and explains when voice is unsupported', () => {
    const onSubmit = vi.fn()
    render(<Composer placeholder="p" submitLabel="Extract" busy={false} maxChars={5} serverTranscription={false} transcribe={vi.fn()} onSubmit={onSubmit} />)
    fireEvent.change(screen.getByLabelText('Input text'), { target: { value: 'too long text' } })
    expect(screen.getByRole('button', { name: /Extract/ })).toBeDisabled()
    expect(screen.getByText(/Voice input is not available/)).toBeInTheDocument()
  })
})
