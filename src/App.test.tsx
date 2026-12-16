import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App Spanish shell with demo dataset', () => {
  it('renders the Spanish shell loading all 13 demo contacts and couple branches', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Contacts Tree' })).toBeInTheDocument();
    expect(screen.getByText('13 contactos')).toBeInTheDocument();
    expect(screen.getByText('Modo demo')).toBeInTheDocument();
    expect(screen.getByText('Tomás Herrera')).toBeInTheDocument();
    expect(screen.getByText('Paula Gómez')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Martín Ríos' })).toBeInTheDocument();
    expect(screen.getByText(/2 ramas de pareja/)).toBeInTheDocument();
  });

  it('switches layout modes, toggles couple branches, and selects linked contacts', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Cónyuge: Sofía Méndez/i }));
    expect(screen.getByRole('heading', { level: 2, name: 'Sofía Méndez' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(screen.getByRole('radio', { name: 'Árbol' })).toBeChecked();

    const coupleToggle = screen.getByRole('button', { name: 'Parejas: ramas' });
    fireEvent.click(coupleToggle);
    expect(screen.getByRole('button', { name: 'Parejas: directas' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('filters agenda contacts by search query', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Clínica Norte' } });

    expect(screen.getByText('Paula Gómez')).toBeInTheDocument();
    expect(screen.queryByText('Tomás Herrera')).not.toBeInTheDocument();
  });
});
