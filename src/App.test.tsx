import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SinResultadosXYZ' } });
    expect(
      screen.getByText('No hay contactos que coincidan con la búsqueda.'),
    ).toBeInTheDocument();
  });

  it('handles unlinked contacts in tree mode and announces vCard export in Spanish', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Tomás Herrera/i }));
    expect(screen.getByRole('heading', { level: 2, name: 'Tomás Herrera' })).toBeInTheDocument();
    expect(
      screen.getByText('Todavía no tiene vínculos cargados en el mapa de prueba.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(screen.getByText('1 en mapa · 0 vínculos · 0 ramas de pareja')).toBeInTheDocument();

    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Exportar .vcf' }));
      expect(screen.getByText(/Se (prepararon|exportaron) 13/)).toBeInTheDocument();
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    } finally {
      anchorClickSpy.mockRestore();
    }
  });
});
