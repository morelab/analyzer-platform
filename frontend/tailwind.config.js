/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        'ami-azul': '#002148',
        'ami-azul-claro': '#8ECAE6',
        'ami-turquesa': '#058ABF',
        'ami-oro': '#FFA600',
        'ami-gris': '#f5f7f9',
      },
      fontFamily: {
        sans: ['"Noto Sans"', 'Helvetica', 'Arial', 'sans-serif'],
        heading: ['Raleway', '"Noto Sans"', 'Helvetica', 'Arial', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
