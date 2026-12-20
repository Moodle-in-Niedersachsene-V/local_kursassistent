// This file is part of Moodle - http://moodle.org/
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <http://www.gnu.org/licenses/>.

/**
 * Kursassistent: Modal-Logik.
 *
 * @module     local_kursassistent/assistent
 * @copyright  2026 Moodle in Niedersachsen e. V.
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
define(['jquery', 'core/ajax', 'core/notification', 'core/str', 'core/sortable_list',
    'local_kursassistent/rueckkehr', 'core/templates'],
        function($, Ajax, Notification, Str, SortableList, Rueckkehr, Templates) {

    var courseid = null;
    var etwasEingefuegt = false;

    /**
     * Merker für die Rückkehr vom Formular: vorhandene Aktivitäten und Name des Bausteins.
     * Wird beim ersten Aufbau der Übersicht verbraucht.
     */
    var rueckkehrNeu = null;
    var dashboardAktiv = false;

    // Bereich des Dashboards, in den die Rückkehr nach einem Moodle-Formular führt.
    var ZIELTAB = {datei: 'bausteine', aktivitaet: 'uebersicht', kursformat: 'einrichtung', vorlage: 'einrichtung'};

    /**
     * Erzeugt ein Moodle-konformes Hilfe-Icon (blaues Fragezeichen mit Popover).
     *
     * @param {string} titleKey Sprachschlüssel für den Popover-Titel
     * @param {string} textKey Sprachschlüssel für den Popover-Text
     * @return {jQuery}
     */
    function erstelleHilfeIcon(titleKey, textKey) {
        var $icon = $('<a>', {
            'class': 'btn btn-link p-0 ml-1 local-kursassistent-helpicon',
            'role': 'button',
            'tabindex': '0',
            'aria-label': 'Hilfe',
            'data-title-key': titleKey,
            'data-text-key': textKey
        });
        $icon.append($('<i>', {'class': 'icon fa fa-question-circle text-info fa-fw'}));

        // Popover beim ersten Klick laden und anzeigen.
        $icon.on('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            var $self = $(this);
            // Bereits offen → schließen.
            if ($self.data('popover-open')) {
                $self.data('popover-open', false);
                $('.local-kursassistent-helppopover').remove();
                return;
            }
            // Andere Popovers schließen.
            $('.local-kursassistent-helppopover').remove();
            $('.local-kursassistent-helpicon').data('popover-open', false);

            var tKey = $self.data('title-key');
            var bKey = $self.data('text-key');
            Str.get_strings([
                {key: tKey, component: 'local_kursassistent'},
                {key: bKey, component: 'local_kursassistent'}
            ]).done(function(strings) {
                var $pop = $('<div>', {'class': 'local-kursassistent-helppopover popover bs-popover-bottom show'});
                $pop.append($('<div>', {'class': 'arrow'}));
                $pop.append($('<h3>', {'class': 'popover-header', text: strings[0]}));
                $pop.append($('<div>', {'class': 'popover-body'}).html(strings[1]));
                $self.after($pop);
                $self.data('popover-open', true);

                // Schließen bei Klick außerhalb.
                setTimeout(function() {
                    $(document).one('click', function() {
                        $pop.remove();
                        $self.data('popover-open', false);
                    });
                }, 10);
            });
        });

        return $icon;
    }

    /**
     * Baut das Feld für den Namen eines Videos mit Hilfe-Symbol.
     *
     * Der Name erscheint in den Listen des Assistenten, etwa bei der Abschlussverfolgung.
     *
     * @param {Number} typeid Baustein, zu dem das Feld gehört
     * @return {jQuery}
     */
    function baueNamensfeld(typeid) {
        var feldid = 'local-kursassistent-videoname-' + typeid;
        var $feld = $('<div>', {'class': 'local-kursassistent-namensfeld mb-2'});
        var $beschriftung = $('<div>', {'class': 'd-flex align-items-center mb-1'});
        $beschriftung.append($('<label>', {
            'class': 'small mb-0',
            'for': feldid,
            text: 'Name (optional)'
        }), erstelleHilfeIcon('lernmaterialname', 'lernmaterialname_help'));
        $feld.append($beschriftung, $('<input>', {
            type: 'text',
            id: feldid,
            'class': 'form-control form-control-sm local-kursassistent-videoname',
            maxlength: 100,
            placeholder: 'z. B. Mitose erklärt'
        }));
        return $feld;
    }

    /**
     * Baut die Schaltfläche, die den Kurs im Bearbeitungsmodus öffnet.
     *
     * Dort steht die vollständige Aktivitätenauswahl von Moodle zur Verfügung, auch für Aktivitäten,
     * die die Schuladministration hier nicht angeboten hat.
     *
     * @return {jQuery}
     */
    function baueMehrAktivitaeten() {
        var $zeile = $('<div>', {'class': 'd-flex align-items-center mt-3 local-kursassistent-mehraktivitaeten'});
        var $knopf = $('<button>', {
            type: 'button',
            'class': 'btn btn-outline-secondary btn-sm',
            text: 'Weitere Aktivitäten im Kurs auswählen'
        });
        $knopf.on('click', function() {
            window.location.href = M.cfg.wwwroot + '/course/view.php?id=' + courseid +
                '&edit=on&sesskey=' + encodeURIComponent(M.cfg.sesskey);
        });
        $zeile.append($knopf, erstelleHilfeIcon('aktivitaet_mehr_help_title', 'aktivitaet_mehr_help'));
        return $zeile;
    }

    /**
     * Baut das Modal-Markup basierend auf den geladenen Bausteinen.
     *
     * @param {Object} response Antwort von local_kursassistent_get_bausteine
     * @return {jQuery}
     */
    function baueModal(response) {
        var $overlay = $('<div>', {'class': 'local-kursassistent-overlay'});
        var $modal = $('<div>', {'class': 'local-kursassistent-modal'});

        var $header = $('<div>', {'class': 'd-flex align-items-center justify-content-between mb-2 local-kursassistent-header'});
        var $titleWrap = $('<div>', {'class': 'd-flex align-items-center'});
        $titleWrap.append($('<p>', {'class': 'font-weight-bold mb-0', text: 'Kursassistent'}));
        $titleWrap.append(erstelleHilfeIcon('assistent_help_title', 'assistent_help'));
        $header.append($titleWrap);
        var $closeBtn = $('<button>', {
            'type': 'button',
            'class': 'close local-kursassistent-close',
            'aria-label': 'Schließen',
            title: 'Schließen'
        }).append($('<i>', {'class': 'icon fa fa-times fa-fw m-0', 'aria-hidden': 'true'}));
        $header.append($closeBtn);
        $modal.append($header);

        var kategorien = [
            {key: 'info', label: 'Lerninformationen', typen: ['text'], helpTitle: 'kat_info_help_title', helpText: 'kat_info_help'},
            {key: 'material', label: 'Lernmaterial', typen: ['datei', 'bild', 'video'],
                helpTitle: 'kat_material_help_title', helpText: 'kat_material_help'},
            {key: 'aktivitaet', label: 'Aktivitäten', typen: ['aktivitaet'],
                helpTitle: 'kat_aktivitaet_help_title', helpText: 'kat_aktivitaet_help'},
        ];

        var $list = $('<div>', {'class': 'local-kursassistent-liste mb-3'});

        kategorien.forEach(function(kat) {
            var bausteineInKat = response.bausteine.filter(function(b) {
                return kat.typen.indexOf(b.typ) !== -1;
            });
            if (bausteineInKat.length === 0) {
                return;
            }

            var $gruppe = $('<div>', {
                'class': 'local-kursassistent-gruppe',
                'data-gruppe': 'bausteine',
                'data-bereich': kat.key
            });
            var $gruppenHeader = $('<div>', {'class': 'local-kursassistent-gruppenheader'});
            var $labelWrap = $('<span>', {'class': 'd-flex align-items-center'});
            $labelWrap.append($('<span>', {text: kat.label}));
            if (kat.helpTitle) {
                $labelWrap.append(erstelleHilfeIcon(kat.helpTitle, kat.helpText));
            }
            $gruppenHeader.append($labelWrap);
            $gruppenHeader.append($('<span>', {'class': 'local-kursassistent-gruppenpfeil', text: '▸'}));
            var $gruppenInhalt = $('<div>', {'class': 'local-kursassistent-gruppeninhalt d-none'});
            $gruppe.append($gruppenHeader, $gruppenInhalt);
            $list.append($gruppe);

            bausteineInKat.forEach(function(b) {
                baueBausteinItem(b, $gruppenInhalt, response, $overlay);
            });

            if (kat.typen.indexOf('aktivitaet') !== -1) {
                $gruppenInhalt.append($('<p>', {
                    'class': 'small text-muted mt-2 mb-1',
                    text: 'Moodle öffnet jetzt das Einstellungsformular. Danach geht es hier weiter.'
                }));
                $gruppenInhalt.append(baueMehrAktivitaeten());
            }
        });

        // Vierte Gruppe "Kurseinrichtung": statische Einträge, nicht aus den Bausteinen des
        // Servers gespeist, da es sich um kursweite Aktionen statt Inhalts-Bausteine handelt.
        var $kgGruppe = $('<div>', {'class': 'local-kursassistent-gruppe', 'data-gruppe': 'einrichtung'});
        var $kgHeader = $('<div>', {'class': 'local-kursassistent-gruppenheader'});
        var $kgLabelWrap = $('<span>', {'class': 'd-flex align-items-center'});
        $kgLabelWrap.append($('<span>', {text: 'Kurseinrichtung'}));
        $kgLabelWrap.append(erstelleHilfeIcon('kat_kurseinrichtung_help_title', 'kat_kurseinrichtung_help'));
        $kgHeader.append($kgLabelWrap);
        $kgHeader.append($('<span>', {'class': 'local-kursassistent-gruppenpfeil', text: '▸'}));
        var $kgInhalt = $('<div>', {'class': 'local-kursassistent-gruppeninhalt d-none'});
        $kgGruppe.append($kgHeader, $kgInhalt);
        $list.append($kgGruppe);

        var $formatItem = $('<label>', {'class': 'local-kursassistent-item local-kursassistent-navitem'});
        $formatItem.append($('<span>', {'class': 'local-kursassistent-checkbox-spacer'}));
        var $formatIcon = $('<span>', {'class': 'local-kursassistent-icon'});
        $formatIcon.append($('<img>', {
            src: M.cfg.wwwroot + '/local/kursassistent/pix/layout.svg',
            alt: '',
            'class': 'local-kursassistent-icon-img'
        }));
        $formatItem.attr('data-einrichtung', 'kursformat');
        $formatItem.append($formatIcon, $('<span>', {text: 'Kursformat ändern'}));
        $formatItem.on('click', function(e) {
            e.preventDefault();
            navigiereMitWarnung($overlay, M.cfg.wwwroot + '/course/edit.php?id=' + courseid,
                'Kursformat ändern', function(weiter) {
                    merkeRueck({courseid: courseid, art: 'kursformat', titel: 'Kursformat ändern'});
                    weiter();
                });
        });
        $kgInhalt.append($formatItem);

        if (response.vorlagenverfuegbar) {
            var $vorlageItem = $('<label>', {'class': 'local-kursassistent-item local-kursassistent-navitem'});
            $vorlageItem.append($('<span>', {'class': 'local-kursassistent-checkbox-spacer'}));
            var $vorlageIcon = $('<span>', {'class': 'local-kursassistent-icon'});
            $vorlageIcon.append($('<img>', {
                src: M.cfg.wwwroot + '/local/kursassistent/pix/copy.svg',
                alt: '',
                'class': 'local-kursassistent-icon-img'
            }));
            $vorlageItem.attr('data-einrichtung', 'vorlage');
            $vorlageItem.append($vorlageIcon, $('<span>', {text: 'Kursvorlage übernehmen'}));
            $vorlageItem.on('click', function(e) {
                e.preventDefault();
                navigiereMitWarnung($overlay, M.cfg.wwwroot +
                    '/local/kursassistent/vorlagen.php?courseid=' + courseid, 'Kursvorlage übernehmen',
                function(weiter) {
                    merkeRueck({courseid: courseid, art: 'vorlage', titel: 'Kursvorlage übernehmen'});
                    weiter();
                });
            });
            $kgInhalt.append($vorlageItem);
        }

        // Abschnittsvorlagen-Eintrag.
        var $sectplItem = $('<label>', {'class': 'local-kursassistent-item local-kursassistent-navitem'});
        $sectplItem.append($('<span>', {'class': 'local-kursassistent-checkbox-spacer'}));
        var $sectplIcon = $('<span>', {'class': 'local-kursassistent-icon'});
        $sectplIcon.append($('<img>', {
            src: M.cfg.wwwroot + '/local/kursassistent/pix/file-text.svg',
            alt: '',
            'class': 'local-kursassistent-icon-img'
        }));
        $sectplItem.attr('data-einrichtung', 'abschnittsvorlagen');
        $sectplItem.append($sectplIcon, $('<span>', {text: 'Abschnittsvorlagen'}));
        $sectplItem.on('click', function(e) {
            e.preventDefault();
            oeffneSubpanel($overlay, 'abschnittsvorlagen');
        });
        $kgInhalt.append($sectplItem);

        // Fünfte Gruppe: Lernpfade, Kompetenzen und Statistik.
        var $avGruppe = $('<div>', {'class': 'local-kursassistent-gruppe', 'data-gruppe': 'lernpfade'});
        var $avHeader = $('<div>', {'class': 'local-kursassistent-gruppenheader'});
        var $avLabelWrap = $('<span>', {'class': 'd-flex align-items-center'});
        $avLabelWrap.append($('<span>', {text: 'Lernpfade, Kompetenzen und Statistik'}));
        $avLabelWrap.append(erstelleHilfeIcon('kat_lernpfade_help_title', 'kat_lernpfade_help'));
        $avHeader.append($avLabelWrap);
        $avHeader.append($('<span>', {'class': 'local-kursassistent-gruppenpfeil', text: '▸'}));
        var $avInhalt = $('<div>', {'class': 'local-kursassistent-gruppeninhalt d-none'});
        $avGruppe.append($avHeader, $avInhalt);
        $list.append($avGruppe);

        var avItems = [
            {key: 'abschluss', label: 'Abschlussverfolgung', icon: 'check-circle.svg'},
            {key: 'voraussetzungen', label: 'Voraussetzungen', icon: 'lock.svg'},
            {key: 'lernpfad', label: 'Lernpfad erstellen', icon: 'route.svg'},
            {key: 'uebersicht', label: 'Übersicht', icon: 'eye.svg'},
            {key: 'statistik', label: 'Statistik', icon: 'checklist.svg'},
        ];

        avItems.forEach(function(av) {
            var $avItem = $('<label>', {'class': 'local-kursassistent-item local-kursassistent-navitem'});
            $avItem.append($('<span>', {'class': 'local-kursassistent-checkbox-spacer'}));
            var $avIcon = $('<span>', {'class': 'local-kursassistent-icon'});
            $avIcon.append($('<img>', {
                src: M.cfg.wwwroot + '/local/kursassistent/pix/' + av.icon,
                alt: '',
                'class': 'local-kursassistent-icon-img'
            }));
            $avItem.append($avIcon, $('<span>', {text: av.label}));
            $avItem.on('click', function(e) {
                e.preventDefault();
                oeffneSubpanel($overlay, av.key);
            });
            $avInhalt.append($avItem);
        });

        // Zielabschnitt zuerst anzeigen, damit die Lehrkraft als erstes den Abschnitt wählt.
        var $sectionwrap = $('<div>', {'class': 'mb-3 local-kursassistent-sectionwrap'});
        var $sectionLabel = $('<label>', {'class': 'small text-muted d-flex align-items-center mb-1'});
        $sectionLabel.append($('<span>', {text: 'Zielabschnitt'}));
        $sectionLabel.append(erstelleHilfeIcon('zielabschnitt', 'zielabschnitt_help'));
        $sectionwrap.append($sectionLabel);
        var $sectionrow = $('<div>', {'class': 'local-kursassistent-sectionrow'});
        var $select = $('<select>', {'class': 'form-control local-kursassistent-section'});
        response.sections.forEach(function(s) {
            $select.append($('<option>', {value: s.sectionnum, text: s.name}));
        });
        var $renameBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-outline-secondary local-kursassistent-rename-btn',
            title: 'Abschnitt umbenennen'
        });
        $renameBtn.append($('<img>', {
            src: M.cfg.wwwroot + '/local/kursassistent/pix/pencil.svg',
            alt: '',
            'class': 'local-kursassistent-rename-icon'
        }));
        var $addBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-outline-secondary local-kursassistent-addsection-btn',
            title: 'Neuen Abschnitt erstellen'
        });
        $addBtn.append($('<img>', {
            src: M.cfg.wwwroot + '/local/kursassistent/pix/plus.svg',
            alt: '',
            'class': 'local-kursassistent-rename-icon'
        }));
        $sectionrow.append($select, $renameBtn, $addBtn);
        $sectionwrap.append($sectionrow);

        var $addPanel = $('<div>', {'class': 'local-kursassistent-renamepanel d-none local-kursassistent-addpanel'});
        $addPanel.append($('<label>', {'class': 'small text-muted d-block mb-1', text: 'Name des neuen Abschnitts (optional)'}));
        var $addInput = $('<input>', {
            type: 'text',
            'class': 'form-control local-kursassistent-addinput mb-2',
            placeholder: 'z. B. Woche 5: Bruchrechnung'
        });
        $addPanel.append($addInput);
        var $addFooter = $('<div>', {'class': 'd-flex justify-content-end'});
        var $addCancel = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-secondary mr-2 local-kursassistent-add-cancel',
            text: 'Abbrechen'
        });
        var $addSave = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary local-kursassistent-add-save',
            text: 'Erstellen'
        });
        $addFooter.append($addCancel, $addSave);
        $addPanel.append($addFooter);
        $sectionwrap.append($addPanel);

        var $renamePanel = $('<div>', {'class': 'local-kursassistent-renamepanel d-none'});
        $renamePanel.append($('<label>', {'class': 'local-kursassistent-renamelabel small text-muted d-block mb-1'}));
        var $renameInput = $('<input>', {type: 'text', 'class': 'form-control local-kursassistent-renameinput mb-2'});
        $renamePanel.append($renameInput);
        var $renameFooter = $('<div>', {'class': 'd-flex justify-content-end'});
        var $renameCancel = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-secondary mr-2 local-kursassistent-rename-cancel',
            text: 'Abbrechen'
        });
        var $renameSave = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary local-kursassistent-rename-save',
            text: 'Speichern'
        });
        $renameFooter.append($renameCancel, $renameSave);
        $renamePanel.append($renameFooter);
        $sectionwrap.append($renamePanel);

        $modal.append($sectionwrap);

        $modal.append($list);

        // Subpanel-Container (wird bei Bedarf befüllt).
        var $subpanel = $('<div>', {'class': 'local-kursassistent-subpanel d-none'});
        $modal.append($subpanel);

        var $meldung = $('<div>', {'class': 'local-kursassistent-meldung d-none'});
        $modal.append($meldung);

        var $footer = $('<div>', {'class': 'd-flex justify-content-end local-kursassistent-footer'});
        var $cancel = $('<button>', {
            'type': 'button',
            'class': 'btn btn-secondary mr-2 local-kursassistent-fertig',
            text: 'Fertig'
        });
        var $submit = $('<button>', {
            'type': 'button',
            'class': 'btn btn-primary local-kursassistent-submit',
            text: 'Bausteine einfügen'
        });
        $footer.append($cancel, $submit);
        $modal.append($footer);

        $overlay.append($modal);

        $list.on('click', '.local-kursassistent-gruppenheader', function() {
            var $header = $(this);
            var $inhalt = $header.next('.local-kursassistent-gruppeninhalt');
            $inhalt.toggleClass('d-none');
            var $pfeil = $header.find('.local-kursassistent-gruppenpfeil');
            $pfeil.text($pfeil.text() === '▸' ? '▾' : '▸');
        });

        $list.on('change', '.local-kursassistent-checkbox', function() {
            var $cb = $(this);
            var typeid = $cb.data('typeid');
            var checked = $cb.is(':checked');
            $list.find('[data-typeid="' + typeid + '"]').not('.local-kursassistent-checkbox').toggleClass('d-none', !checked);

            // Ist „PeerTube-Video wählen“ der vorgewählte Reiter, muss die Galerie sofort laden.
            // Sonst gibt es nichts zum Auswählen, bis jemand den Reiter wechselt und zurückkehrt.
            if (checked) {
                var $wrap = $list.find('.local-kursassistent-videowrap[data-typeid="' + typeid + '"]');
                if ($wrap.find('.local-kursassistent-tabbtn.active').data('tab') === 'verlinken') {
                    ladeVideoGalerie($wrap.find('.local-kursassistent-videogallery'));
                }
            }
        });

        $list.on('click', '.local-kursassistent-tabbtn', function() {
            var $btn = $(this);
            var tab = $btn.data('tab');
            var $wrap = $btn.closest('.local-kursassistent-videowrap');
            $wrap.find('.local-kursassistent-tabbtn').removeClass('active');
            $btn.addClass('active');
            $wrap.find('.local-kursassistent-tabpane').addClass('d-none');
            $wrap.find('.local-kursassistent-tabpane[data-tab="' + tab + '"]').removeClass('d-none');

            if (tab === 'verlinken') {
                ladeVideoGalerie($wrap.find('.local-kursassistent-videogallery'));
            }
        });

        $list.on('click', '.local-kursassistent-galerie-item', function() {
            var $item = $(this);
            $item.closest('.local-kursassistent-videogallery').find('.local-kursassistent-galerie-item').removeClass('selected');
            $item.addClass('selected');

            // Der Titel des Videos dient als Vorschlag für den Namen, solange niemand selbst
            // einen Namen eingetippt hat.
            var $name = $item.closest('.local-kursassistent-videowrap').find('.local-kursassistent-videoname');
            if (!$name.val() || $name.data('vorschlag')) {
                $name.val($item.attr('title') || '').data('vorschlag', true);
            }
        });

        $list.on('input', '.local-kursassistent-videoname', function() {
            $(this).data('vorschlag', false);
        });

        $overlay.on('click', '.local-kursassistent-addsection-btn', function() {
            $overlay.find('.local-kursassistent-renamepanel').not('.local-kursassistent-addpanel').addClass('d-none');
            $overlay.find('.local-kursassistent-addinput').val('');
            $overlay.find('.local-kursassistent-addpanel').removeClass('d-none');
        });

        $overlay.on('click', '.local-kursassistent-add-cancel', function() {
            $overlay.find('.local-kursassistent-addpanel').addClass('d-none');
        });

        $overlay.on('click', '.local-kursassistent-add-save', function() {
            var name = $overlay.find('.local-kursassistent-addinput').val().trim();
            var $saveBtn = $(this);
            $saveBtn.prop('disabled', true).text('Erstellt …');

            Ajax.call([{
                methodname: 'local_kursassistent_create_section',
                args: {courseid: courseid, name: name}
            }])[0].done(function(res) {
                var $select = $overlay.find('.local-kursassistent-section');
                $select.append($('<option>', {value: res.sectionnum, text: res.name}));
                $select.val(res.sectionnum);
                $overlay.find('.local-kursassistent-addpanel').addClass('d-none');
                $saveBtn.prop('disabled', false).text('Erstellen');
            }).fail(function() {
                $saveBtn.prop('disabled', false).text('Erstellen');
                Notification.alert('Fehler', 'Der Abschnitt konnte nicht erstellt werden.', 'OK');
            });
        });

        $overlay.on('click', '.local-kursassistent-rename-btn', function() {
            $overlay.find('.local-kursassistent-addpanel').addClass('d-none');
            var $select = $overlay.find('.local-kursassistent-section');
            var aktuellerName = $select.find('option:selected').text();
            var $panel = $overlay.find('.local-kursassistent-renamepanel');
            $panel.find('.local-kursassistent-renamelabel').text('Neuer Name für „' + aktuellerName + '"');
            $panel.find('.local-kursassistent-renameinput').val(aktuellerName);
            $panel.removeClass('d-none');
            $select.prop('disabled', true);
        });

        $overlay.on('click', '.local-kursassistent-rename-cancel', function() {
            $overlay.find('.local-kursassistent-renamepanel').addClass('d-none');
            $overlay.find('.local-kursassistent-section').prop('disabled', false);
        });

        $overlay.on('click', '.local-kursassistent-rename-save', function() {
            var $select = $overlay.find('.local-kursassistent-section');
            var sectionnum = parseInt($select.val(), 10);
            var neuerName = $overlay.find('.local-kursassistent-renameinput').val().trim();

            if (!neuerName) {
                return;
            }

            var $saveBtn = $(this);
            $saveBtn.prop('disabled', true).text('Speichert …');

            Ajax.call([{
                methodname: 'local_kursassistent_rename_section',
                args: {courseid: courseid, sectionnum: sectionnum, name: neuerName}
            }])[0].done(function(res) {
                $select.find('option:selected').text(res.name);
                $overlay.find('.local-kursassistent-renamepanel').addClass('d-none');
                $select.prop('disabled', false);
                $saveBtn.prop('disabled', false).text('Speichern');
            }).fail(function() {
                $saveBtn.prop('disabled', false).text('Speichern');
                Notification.alert('Fehler', 'Der Abschnitt konnte nicht umbenannt werden.', 'OK');
            });
        });

        return $overlay;
    }

    /**
     * Baut ein einzelnes Baustein-Item (Checkbox/Navitem + zugehörige Zusatzelemente)
     * und hängt es an den übergebenen Gruppen-Container an.
     *
     * @param {Object} b Baustein-Daten
     * @param {jQuery} $container Ziel-Container (Gruppeninhalt)
     * @param {Object} response Gesamte Serverantwort (für Video-Status etc.)
     * @param {jQuery} $overlay Das Modal-Overlay (für Zugriff auf Zielabschnitt)
     */
    function baueBausteinItem(b, $container, response, $overlay) {
        var $item = $('<label>', {'class': 'local-kursassistent-item'});
        var $checkbox = $('<input>', {
            type: 'checkbox',
            'class': 'local-kursassistent-checkbox',
            'data-typeid': b.id,
            'data-typ': b.typ
        });
        var $iconwrap = $('<span>', {'class': 'local-kursassistent-icon'});
        $iconwrap.append($('<img>', {src: b.iconurl, alt: '', 'class': 'local-kursassistent-icon-img'}));
        var $label = $('<span>', {text: b.titel});
        $item.append($checkbox, $iconwrap, $label);
        $container.append($item);

        if (b.typ === 'text') {
            var $textarea = $('<textarea>', {
                'class': 'local-kursassistent-textinput d-none',
                'data-typeid': b.id,
                rows: 2,
                placeholder: b.titel
            }).val(stripHtml(b.platzhalter));
            $container.append($textarea);
        }

        if (b.typ === 'video') {
            var $videowrap = $('<div>', {
                'class': 'local-kursassistent-videowrap d-none',
                'data-typeid': b.id
            });

            if (!response.videoaktiv) {
                $videowrap.append($('<p>', {
                    'class': 'text-muted small mb-0',
                    text: 'Video-Funktion ist an dieser Schule nicht aktiviert.'
                }));
            } else {
                var tabs = [];
                if (response.repoverfuegbar) {
                    tabs.push('verlinken');
                }
                if (response.uploadverfuegbar) {
                    tabs.push('hochladen');
                }
                tabs.push('link');

                var $tabbar = $('<div>', {'class': 'local-kursassistent-tabbar'});
                var $panes = $('<div>', {'class': 'local-kursassistent-tabpanes'});

                var tabLabels = {
                    verlinken: 'PeerTube-Video wählen',
                    hochladen: 'Video hochladen',
                    link: 'Anderer Video-Link'
                };

                tabs.forEach(function(tab, idx) {
                    var $btn = $('<button>', {
                        type: 'button',
                        'class': 'local-kursassistent-tabbtn' + (idx === 0 ? ' active' : ''),
                        'data-tab': tab,
                        text: tabLabels[tab]
                    });
                    $tabbar.append($btn);

                    var $pane = $('<div>', {
                        'class': 'local-kursassistent-tabpane' + (idx === 0 ? '' : ' d-none'),
                        'data-tab': tab
                    });

                    if (tab === 'verlinken') {
                        $pane.append($('<p>', {
                            'class': 'small text-muted mb-2',
                            text: 'Wähle ein bereits auf eurem PeerTube vorhandenes Video aus:'
                        }));
                        $pane.append($('<div>', {
                            'class': 'local-kursassistent-videogallery',
                            'data-typeid': b.id,
                            'data-loaded': '0'
                        }));
                    } else if (tab === 'hochladen') {
                        $pane.append($('<p>', {
                            'class': 'small text-muted mb-2',
                            text: 'Falls du noch keinen PeerTube-Kanal hast, wirst du zuerst zur ' +
                                'Einrichtung eines Kanals geführt. Danach kannst du hier das Video hochladen.'
                        }));
                        if (!response.channelready) {
                            $pane.append($('<a>', {
                                href: M.cfg.wwwroot + '/local/peertubeupload/index.php',
                                target: '_blank',
                                'class': 'btn btn-sm btn-primary',
                                text: 'Video hochladen'
                            }));
                        } else {
                            $pane.append($('<input>', {type: 'file', 'class': 'local-kursassistent-fileinput', accept: 'video/*'}));
                        }
                    } else if (tab === 'link') {
                        $pane.append($('<p>', {
                            'class': 'small text-muted mb-2',
                            text: 'Link zu einem Video von einer anderen Plattform einfügen (z. B. YouTube, Vimeo):'
                        }));
                        $pane.append($('<input>', {
                            type: 'url',
                            'class': 'form-control local-kursassistent-linkinput',
                            placeholder: 'https://...'
                        }));
                    }

                    $panes.append($pane);
                });

                $videowrap.append(baueNamensfeld(b.id), $tabbar, $panes,
                    baueVideoDarstellung(b.id, !!response.videolearnverfuegbar));
            }

            $container.append($videowrap);
        }

        if (b.typ === 'datei' || b.typ === 'bild') {
            // Datei/Bild-Bausteine navigieren direkt zur Picker-Seite (echter Moodle-Datei-Picker
            // mit allen konfigurierten Repositories) statt einer Checkbox-Batch-Auswahl.
            $item.addClass('local-kursassistent-navitem');
            $checkbox.replaceWith($('<span>', {'class': 'local-kursassistent-checkbox-spacer'}));
            $item.on('click', function(e) {
                e.preventDefault();
                var sectionnum = parseInt($overlay.find('.local-kursassistent-section').val(), 10) || 0;
                var url = M.cfg.wwwroot + '/local/kursassistent/pick_file.php?courseid=' +
                    courseid + '&sectionnum=' + sectionnum + '&typeid=' + b.id;
                navigiereMitWarnung($overlay, url, b.titel, function(weiter) {
                    merkeRueck({
                        courseid: courseid,
                        art: 'datei',
                        titel: b.titel,
                        typeid: b.id,
                        sectionnum: sectionnum
                    });
                    weiter();
                });
            });
        }

        if (b.typ === 'aktivitaet') {
            // Aktivitäts-Bausteine öffnen Moodles natives Formular im selben Tab. Vorher merkt sich
            // der Assistent, dass er nach dem Speichern wieder aufgehen soll.
            $item.addClass('local-kursassistent-navitem');
            $checkbox.replaceWith($('<span>', {'class': 'local-kursassistent-checkbox-spacer'}));
            $item.on('click', function(e) {
                e.preventDefault();
                var sectionnum = parseInt($overlay.find('.local-kursassistent-section').val(), 10) || 0;
                var url = M.cfg.wwwroot + '/course/modedit.php?add=' +
                    encodeURIComponent(b.modname) + '&type=&course=' + courseid +
                    '&section=' + sectionnum + '&return=0&sr=0';
                navigiereMitWarnung($overlay, url, b.titel, function(weiter) {
                    merkeRueckkehr(b, sectionnum, weiter);
                });
            });
        }
    }

    /**
     * Entfernt einfache HTML-Tags aus einem Platzhaltertext für die Vorbefüllung.
     *
     * @param {String} html
     * @return {String}
     */
    function stripHtml(html) {
        if (!html) {
            return '';
        }
        var $tmp = $('<div>').html(html);
        return $tmp.text();
    }

    /**
     * Lädt die PeerTube-Videoliste nach und rendert sie als klickbare Galerie.
     *
     * @param {jQuery} $gallery
     */
    function ladeVideoGalerie($gallery) {
        if ($gallery.data('loaded') === 1 || $gallery.attr('data-loaded') === '1') {
            return;
        }
        $gallery.attr('data-loaded', '1');
        $gallery.append($('<p>', {'class': 'small text-muted mb-0', text: 'Lade Videos …'}));

        Ajax.call([{
            methodname: 'local_kursassistent_get_peertube_videos',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            $gallery.empty();

            if (!response.available) {
                $gallery.append($('<p>', {
                    'class': 'small text-muted mb-0',
                    text: 'Kein Video-Repository für diese Schule konfiguriert.'
                }));
                return;
            }
            if (response.videos.length === 0) {
                $gallery.append($('<p>', {'class': 'small text-muted mb-0', text: 'Keine Videos gefunden.'}));
                return;
            }

            response.videos.forEach(function(v) {
                var $item = $('<div>', {
                    'class': 'local-kursassistent-galerie-item',
                    'data-url': v.url,
                    'title': v.titel
                });
                if (v.thumbnail) {
                    $item.append($('<img>', {src: v.thumbnail, alt: ''}));
                }
                $item.append($('<span>', {text: v.titel}));
                $gallery.append($item);
            });
        }).fail(function() {
            $gallery.empty().append($('<p>', {'class': 'small text-danger mb-0', text: 'Videos konnten nicht geladen werden.'}));
        });
    }

    /**
     * Lädt eine Videodatei über den eigenen Upload-Endpunkt hoch (kein Webservice,
     * da echter Multipart-Upload).
     *
     * @param {Number} sectionnum
     * @param {Number} typeid
     * @param {File} file
     * @param {String} name Name für die Listen des Assistenten, leer für den Standardnamen
     * @param {String} darstellung text, url oder videolearn
     * @return {jQuery.Promise}
     */
    function ladeVideoHoch(sectionnum, typeid, file, name, darstellung) {
        var formdata = new FormData();
        formdata.append('sesskey', M.cfg.sesskey);
        formdata.append('courseid', courseid);
        formdata.append('sectionnum', sectionnum);
        formdata.append('typeid', typeid);
        formdata.append('videofile', file);
        formdata.append('name', name || '');
        formdata.append('darstellung', darstellung || 'text');

        var deferred = $.Deferred();

        fetch(M.cfg.wwwroot + '/local/kursassistent/upload_video.php', {
            method: 'POST',
            body: formdata,
            credentials: 'same-origin'
        }).then(function(response) {
            return response.json();
        }).then(function(data) {
            if (data.success) {
                deferred.resolve(data);
            } else {
                deferred.reject(data.error || 'upload_failed');
            }
            return data;
        }).catch(function(error) {
            deferred.reject(error);
        });

        return deferred.promise();
    }

    /**
     * Liest die Eingaben eines Video-Bausteins und legt sie in die Listen für Webservice und Upload.
     *
     * @param {jQuery} $overlay
     * @param {Number} typeid Baustein-ID
     * @param {Array} auswahl Liste der Bausteine für den Webservice
     * @param {Array} videouploads Liste der hochzuladenden Dateien
     * @return {Boolean} false, wenn weder ein Video noch eine Datei noch ein Link angegeben wurde
     */
    function sammleVideo($overlay, typeid, auswahl, videouploads) {
        var $wrap = $overlay.find('.local-kursassistent-videowrap[data-typeid="' + typeid + '"]');
        var activeTab = $wrap.find('.local-kursassistent-tabbtn.active').data('tab');
        var name = $wrap.find('.local-kursassistent-videoname').val() || '';
        var darstellung = $wrap.find('.local-kursassistent-darstellung:checked').val() || 'text';

        if (activeTab === 'hochladen') {
            var $fileinput = $wrap.find('.local-kursassistent-fileinput');
            var file = $fileinput.length && $fileinput[0].files.length ? $fileinput[0].files[0] : null;
            if (!file) {
                return false;
            }
            videouploads.push({typeid: typeid, file: file, name: name, darstellung: darstellung});
            return true;
        }

        var url;
        if (activeTab === 'link') {
            url = $wrap.find('.local-kursassistent-linkinput').val() || '';
        } else {
            var $selected = $wrap.find('.local-kursassistent-galerie-item.selected');
            url = $selected.length ? $selected.data('url') : '';
        }
        if (!url) {
            return false;
        }

        if (darstellung !== 'text') {
            auswahl.push({typeid: typeid, inhalt: '', name: name, darstellung: darstellung, videourl: url});
            return true;
        }

        // URL in eigenem Absatz, Linktext = URL: passt zum bestehenden Fallback-Renderer von
        // repository_peertubeoauth, der solche Links in ein eingebettetes iFrame umwandelt.
        // Der umgebende Container begrenzt die Darstellungsgröße.
        var safeUrl = $('<div>').text(url).html();
        var ziel = activeTab === 'link' ? ' target="_blank" rel="noopener"' : '';
        auswahl.push({
            typeid: typeid,
            inhalt: '<div class="local-kursassistent-video-embed"><p><a href="' + safeUrl + '"' + ziel + '>' +
                safeUrl + '</a></p></div>',
            name: name
        });
        return true;
    }

    /**
     * Baut die Fortschrittsbalken der Statistik: ein einklappbarer Block je Abschnitt.
     *
     * Die Überschrift zeigt Anzahl und mittleren Fortschritt, damit auch ein eingeklappter Abschnitt
     * etwas aussagt. Die Abschnitte sind zu Beginn eingeklappt. Ein Knopf klappt alle zusammen oder auf.
     *
     * @param {Array} activities Aktivitäten der Statistik, nach Abschnitt sortiert
     * @return {jQuery}
     */
    function baueStatistikBalken(activities) {
        var $bereich = $('<div>', {'class': 'local-kursassistent-stat-balken mb-3'});
        var gruppen = [];
        activities.forEach(function(activity) {
            var letzte = gruppen[gruppen.length - 1];
            if (!letzte || letzte.nummer !== activity.sectionnum) {
                letzte = {nummer: activity.sectionnum, name: activity.sectionname, aktivitaeten: []};
                gruppen.push(letzte);
            }
            letzte.aktivitaeten.push(activity);
        });

        var $alle = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary mb-2',
            text: '▸ Alle Abschnitte ausklappen'
        });
        var $koepfe = $();
        var $inhalte = $();

        gruppen.forEach(function(gruppe, index) {
            var moeglich = 0;
            var erledigt = 0;
            gruppe.aktivitaeten.forEach(function(a) {
                moeglich += a.totalusers;
                erledigt += a.completedusers;
            });
            var prozent = moeglich > 0 ? Math.round((erledigt / moeglich) * 100) : 0;
            var inhaltid = 'local-kursassistent-stat-abschnitt-' + index;

            var $kopf = $('<button>', {
                type: 'button',
                'class': 'btn btn-link p-0 mt-3 mb-1 text-left local-kursassistent-stat-section-header',
                'aria-expanded': 'false',
                'aria-controls': inhaltid
            });
            $kopf.append($('<span>', {'class': 'local-kursassistent-stat-pfeil mr-1', text: '▸'}));
            $kopf.append($('<span>', {text: gruppe.name}));
            $kopf.append($('<span>', {
                'class': 'small text-muted ml-2',
                text: gruppe.aktivitaeten.length + ' Aktivitäten · ' + prozent + ' %'
            }));

            var $inhalt = $('<div>', {id: inhaltid, 'class': 'd-none'});
            gruppe.aktivitaeten.forEach(function(activity) {
                var anteil = activity.totalusers > 0
                    ? Math.round((activity.completedusers / activity.totalusers) * 100)
                    : 0;
                var $row = $('<div>', {'class': 'local-kursassistent-stat-row mb-2'});
                var $label = $('<div>', {'class': 'd-flex justify-content-between align-items-center mb-1'});
                $label.append($('<span>', {'class': 'small'})
                    .append($('<span>', {'class': 'badge badge-secondary mr-1', text: activity.modname}))
                    .append($('<span>', {text: activity.name}))
                );
                $label.append($('<span>', {
                    'class': 'small text-muted',
                    text: activity.completedusers + ' / ' + activity.totalusers
                }));
                $row.append($label, erzeugeBalken(anteil));
                $inhalt.append($row);
            });

            $kopf.on('click', function() {
                var offen = $kopf.attr('aria-expanded') === 'true';
                $kopf.attr('aria-expanded', offen ? 'false' : 'true');
                $kopf.find('.local-kursassistent-stat-pfeil').text(offen ? '▸' : '▾');
                $inhalt.toggleClass('d-none', offen);
            });

            $koepfe = $koepfe.add($kopf);
            $inhalte = $inhalte.add($inhalt);
            $bereich.append($('<div>').append($kopf), $inhalt);
        });

        $alle.on('click', function() {
            // Ist mindestens ein Abschnitt offen, klappt der Knopf alle zu, sonst alle auf.
            var einklappen = $koepfe.filter('[aria-expanded="true"]').length > 0;
            $koepfe.attr('aria-expanded', einklappen ? 'false' : 'true');
            $koepfe.find('.local-kursassistent-stat-pfeil').text(einklappen ? '▸' : '▾');
            $inhalte.toggleClass('d-none', einklappen);
            $alle.text(einklappen ? '▸ Alle Abschnitte ausklappen' : '▾ Alle Abschnitte einklappen');
        });

        return $bereich.prepend($alle);
    }

    /**
     * Baut die Auswahl, wie ein Video im Kurs erscheint.
     *
     * @param {Number} typeid Baustein-ID
     * @param {Boolean} videolearn Interaktives Video (mod_videolearn) anbieten
     * @return {jQuery}
     */
    function baueVideoDarstellung(typeid, videolearn) {
        var optionen = [
            {wert: 'url', text: 'Als Link-Aktivität: erscheint im Arbeitsplaner, Abschluss „Video angesehen“ möglich'},
            {wert: 'text', text: 'Auf der Kursseite abspielen (Textfeld): im Arbeitsplaner nur bei manuellem Abschluss'}
        ];
        if (videolearn) {
            optionen.push({
                wert: 'videolearn',
                text: 'Als interaktives Video (PeerTube oder direkter Videolink, z. B. .mp4): ' +
                    'erscheint im Arbeitsplaner, Fragen im Video möglich'
            });
        }
        var $gruppe = $('<fieldset>', {'class': 'local-kursassistent-videodarstellung mt-2'});
        $gruppe.append($('<legend>', {'class': 'small font-weight-bold mb-1', text: 'Darstellung im Kurs'}));
        optionen.forEach(function(o, idx) {
            var id = 'local-kursassistent-darstellung-' + typeid + '-' + o.wert;
            var $zeile = $('<div>', {'class': 'form-check'});
            $zeile.append($('<input>', {
                type: 'radio',
                id: id,
                name: 'local-kursassistent-darstellung-' + typeid,
                value: o.wert,
                'class': 'form-check-input local-kursassistent-darstellung',
                checked: idx === 0
            }));
            $zeile.append($('<label>', {'class': 'form-check-label small', 'for': id, text: o.text}));
            $gruppe.append($zeile);
        });
        return $gruppe;
    }

    /**
     * Zeigt eine Meldung im Kopfbereich des Fensters an.
     *
     * @param {jQuery} $overlay
     * @param {String} text
     * @param {String} art 'erfolg' oder 'hinweis'
     */
    function zeigeMeldung($overlay, text, art) {
        var $meldung = $overlay.find('.local-kursassistent-meldung');
        $meldung
            .removeClass('d-none local-kursassistent-meldung-erfolg local-kursassistent-meldung-hinweis')
            .addClass('local-kursassistent-meldung-' + art)
            .text(text);
    }

    /**
     * Prüft, ob im Fenster noch nicht eingefügte Auswahlen stehen.
     *
     * @param {jQuery} $overlay
     * @return {Boolean}
     */
    function hatOffeneEingaben($overlay) {
        return $overlay.find('.local-kursassistent-checkbox:checked').length > 0;
    }

    /**
     * Merkt sich vor dem Wechsel zum Moodle-Formular, dass der Assistent danach wieder aufgehen soll.
     *
     * Hält dazu die vorhandenen Aktivitäten fest, damit die neue Aktivität später erkannt werden
     * kann. Scheitert das Laden, wird trotzdem gewechselt; der Assistent öffnet sich dann ohne
     * Markierung.
     *
     * @param {Object} baustein Angeklickter Aktivitäts-Baustein
     * @param {Number} sectionnum Gewählter Zielabschnitt
     * @param {Function} weiter Wird danach aufgerufen und führt den Wechsel aus
     */
    function merkeRueckkehr(baustein, sectionnum, weiter) {
        var daten = {
            courseid: courseid,
            art: 'aktivitaet',
            modname: baustein.modname,
            titel: baustein.titel,
            sectionnum: sectionnum,
            vorher: null
        };
        var fertig = function() {
            merkeRueck(daten);
            weiter();
        };

        Ajax.call([{
            methodname: 'local_kursassistent_get_course_activities',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            daten.vorher = response.activities.map(function(a) {
                return a.cmid;
            });
            fertig();
        }).fail(fertig);
    }

    /**
     * Merkt die Rückkehr und, auf dem Dashboard, den Bereich, in den sie zurückführen soll.
     *
     * @param {Object} daten Angaben zur Rückkehr
     */
    function merkeRueck(daten) {
        if (dashboardAktiv) {
            daten.zurueck = M.cfg.wwwroot + '/local/kursassistent/dashboard.php?courseid=' + courseid +
                '&tab=' + (ZIELTAB[daten.art] || 'stand');
        }
        Rueckkehr.merke(daten);
    }

    /**
     * Öffnet den Assistenten.
     *
     * @param {Function|undefined} nachDemOeffnen Wird mit dem geöffneten Fenster aufgerufen
     */
    function oeffneAssistent(nachDemOeffnen) {
        Ajax.call([{
            methodname: 'local_kursassistent_get_bausteine',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            var $overlay = baueModal(response);
            $('body').append($overlay);
            if (nachDemOeffnen) {
                nachDemOeffnen($overlay);
            }
        }).fail(Notification.exception);
    }

    /**
     * Erklärungen zu den Bereichen der Kurseinrichtung.
     */
    var EINRICHTUNGSTEXT = {
        kursformat: 'Ändere das Format des Kurses, zum Beispiel Themen- oder Wochenformat. ' +
            'Die Kurseinstellungen öffnen sich, danach geht es hier weiter.',
        vorlage: 'Übernimm die Struktur einer Kursvorlage in diesen Kurs.',
        abschnittsvorlagen: 'Wende eine Abschnittsvorlage auf einen Abschnitt des Kurses an.',
        kurserstellung: 'Lege einen neuen Kurs an, leer oder mit einem bestehenden Kurs als Grundlage.',
        sicherung: 'Sichere diesen Kurs ohne Eingeschriebene und lade die Sicherung direkt herunter.'
    };

    /**
     * Verfolgt einen Hintergrundauftrag, bis er fertig ist.
     *
     * @param {String} art sicherung oder kopie
     * @param {jQuery} $anzeige Bereich für die Statusmeldung
     * @param {Boolean} mitEnde false: nur laufende Aufträge anzeigen, alte Ergebnisse ignorieren
     * @param {Function} fertig Wird mit der Antwort aufgerufen, wenn der Auftrag endet
     */
    function ueberwacheAuftrag(art, $anzeige, mitEnde, fertig) {
        var versuche = 0;
        var gesehen = false;
        var pruefe = function() {
            Ajax.call([{
                methodname: 'local_kursassistent_get_job_status',
                args: {courseid: courseid, art: art}
            }])[0].done(function(r) {
                if (r.status === 'wartet' || r.status === 'laeuft') {
                    var text = r.status === 'wartet' ?
                        'Der Auftrag wartet auf den nächsten Cron-Lauf …' : 'Der Auftrag läuft im Hintergrund …';
                    $anzeige.empty().append($('<div>', {'class': 'alert alert-info', text: text}));
                    gesehen = true;
                    versuche++;
                    if (versuche < 240) {
                        window.setTimeout(pruefe, 5000);
                    }
                } else if ((mitEnde || gesehen) && (r.status === 'fertig' || r.status === 'fehler')) {
                    $anzeige.empty().append($('<div>', {
                        'class': 'alert ' + (r.status === 'fertig' ? 'alert-success' : 'alert-danger'),
                        text: r.text
                    }));
                    fertig(r);
                }
            });
        };
        pruefe();
    }

    /**
     * Zeigt eine Fehlermeldung in einem Bereich.
     *
     * @param {jQuery} $panel
     * @param {String} text
     */
    function zeigePanelFehler($panel, text) {
        $panel.empty().append($('<div>', {'class': 'alert alert-danger', text: text}));
    }

    /**
     * Baut die Auswahl für den Weg zum neuen Kurs und den Weiter-Knopf.
     *
     * @param {jQuery} $panel
     * @param {Object} daten Kursbereiche und Kurse als Grundlage
     */
    function baueKurserstellung($panel, daten) {
        var name = 'local-kursassistent-erstellart';
        var $leer = $('<input>', {type: 'radio', name: name, id: name + '-leer', value: 'leer', checked: true});
        var $kopie = $('<input>', {type: 'radio', name: name, id: name + '-kopie', value: 'kopie'});
        var $kategorie = $('<select>', {'class': 'form-control mb-3', id: name + '-kategorie'});
        daten.kategorien.forEach(function(k) {
            $kategorie.append($('<option>', {value: k.id, text: k.name}));
        });
        var $quelle = $('<select>', {'class': 'form-control mb-3', id: name + '-quelle'});
        daten.quellkurse.forEach(function(k) {
            $quelle.append($('<option>', {value: k.id, text: k.name}));
        });
        $kopie.prop('disabled', daten.quellkurse.length === 0);

        var $leerBox = $('<div>', {'class': 'mb-3'});
        $leerBox.append($('<div>', {'class': 'form-check mb-2'}).append($leer,
            $('<label>', {'class': 'form-check-label ml-1', 'for': name + '-leer', text: 'Leeren Kurs erstellen'})));
        $leerBox.append($('<label>', {'class': 'small text-muted', 'for': name + '-kategorie', text: 'Kursbereich'}), $kategorie);

        var $kopieBox = $('<div>', {'class': 'mb-3'});
        $kopieBox.append($('<div>', {'class': 'form-check mb-2'}).append($kopie,
            $('<label>', {'class': 'form-check-label ml-1', 'for': name + '-kopie',
                text: 'Bestehenden Kurs als Grundlage verwenden'})));
        $kopieBox.append($('<label>', {'class': 'small text-muted', 'for': name + '-quelle', text: 'Kurs als Grundlage'}), $quelle);
        $kopieBox.append($('<p>', {'class': 'small text-muted', text: 'Den Kursbereich wählst du im nächsten Schritt.'}));

        var umschalten = function() {
            var kopie = $kopie.is(':checked');
            $kategorie.prop('disabled', kopie);
            $quelle.prop('disabled', !kopie);
        };
        $leer.on('change', umschalten);
        $kopie.on('change', umschalten);
        umschalten();

        var $weiter = $('<button>', {type: 'button', 'class': 'btn btn-primary', text: 'Weiter'});
        $weiter.on('click', function() {
            if ($kopie.is(':checked')) {
                window.location.href = M.cfg.wwwroot + '/backup/copy.php?id=' + encodeURIComponent($quelle.val());
            } else {
                window.location.href = M.cfg.wwwroot + '/course/edit.php?category=' + encodeURIComponent($kategorie.val());
            }
        });
        var $zeile = $('<div>', {'class': 'd-flex align-items-center'});
        $zeile.append($weiter, erstelleHilfeIcon('kat_kurserstellung_help_title', 'kat_kurserstellung_help'));
        $panel.empty().append($leerBox, $kopieBox, $zeile);
    }

    /**
     * Zeigt die Kurserstellung: leerer Kurs in einem Kursbereich oder Kopie eines bestehenden Kurses.
     *
     * @param {jQuery} $panel
     */
    function rendereKurserstellung($panel) {
        $panel.empty().append($('<p>', {'class': 'text-muted', text: 'Lade Kursbereiche …'}));
        Ajax.call([{
            methodname: 'local_kursassistent_get_kurserstellung',
            args: {courseid: courseid}
        }])[0].done(function(daten) {
            if (daten.kategorien.length === 0) {
                $panel.empty().append($('<div>', {
                    'class': 'alert alert-info',
                    text: 'Du darfst in keinem Kursbereich Kurse anlegen. Bitte wende dich an die Schuladministration.'
                }));
                return;
            }
            baueKurserstellung($panel, daten);
        }).fail(function() {
            zeigePanelFehler($panel, 'Die Kursbereiche konnten nicht geladen werden.');
        });
    }

    /**
     * Baut die Liste der Sicherungen mit Download-Knöpfen.
     *
     * @param {jQuery} $liste
     * @param {Object} daten Antwort von local_kursassistent_get_backups
     */
    function baueSicherungsliste($liste, daten) {
        $liste.empty();
        if (daten.files.length === 0) {
            $liste.append($('<p>', {'class': 'small text-muted', text: 'Es gibt noch keine Sicherung dieses Kurses.'}));
        } else {
            var $tabelle = $('<table>', {'class': 'table table-sm'});
            daten.files.forEach(function(datei, index) {
                var $zeile = $('<tr>');
                $zeile.append($('<td>', {text: datei.filename}), $('<td>', {'class': 'text-nowrap', text: datei.time}),
                    $('<td>', {'class': 'text-nowrap', text: datei.size}));
                // Die neueste Sicherung lädt der große Knopf unter der Liste herunter.
                var $aktion = $('<td>', {'class': 'text-right'});
                if (index === 0) {
                    $aktion.append($('<span>', {'class': 'badge badge-secondary', text: 'Neueste'}));
                } else {
                    $aktion.append($('<a>', {'class': 'btn btn-outline-primary btn-sm', href: datei.url, text: 'Herunterladen'}));
                }
                $zeile.append($aktion);
                $tabelle.append($zeile);
            });
            $liste.append($tabelle);
        }
        // Der Knopf lädt die neueste Sicherung direkt herunter. Die Liste ist nach Datum absteigend sortiert.
        if (daten.files.length > 0) {
            $liste.append($('<a>', {
                'class': 'btn btn-primary mt-2',
                href: daten.files[0].url,
                text: 'Kurssicherung herunterladen'
            }));
        } else {
            $liste.append($('<button>', {
                type: 'button',
                'class': 'btn btn-primary mt-2',
                disabled: true,
                text: 'Kurssicherung herunterladen'
            }));
        }
    }

    /**
     * Zeigt die Kurssicherung ohne Eingeschriebene mit direktem Download.
     *
     * @param {jQuery} $panel
     */
    function rendereSicherung($panel) {
        $panel.empty().append($('<p>', {'class': 'text-muted', text: 'Lade Sicherungen …'}));
        var laden = function() {
            return Ajax.call([{methodname: 'local_kursassistent_get_backups', args: {courseid: courseid}}])[0];
        };
        laden().done(function(daten) {
            if (!daten.cancreate || !daten.candownload) {
                $panel.empty().append($('<div>', {
                    'class': 'alert alert-info',
                    text: 'Du hast kein Recht, diesen Kurs zu sichern. Bitte wende dich an die Schuladministration.'
                }));
                return;
            }
            var $meldung = $('<div>', {'class': 'mb-2'});
            var $liste = $('<div>', {'class': 'mt-3'});
            var $knopf = $('<button>', {
                type: 'button',
                'class': 'btn btn-primary',
                text: 'Sicherung ohne Eingeschriebene erstellen'
            });
            var aktualisiere = function() {
                laden().done(function(neu) {
                    baueSicherungsliste($liste, neu);
                });
            };
            $knopf.on('click', function() {
                $knopf.prop('disabled', true).text('Sicherung läuft …');
                $meldung.empty();
                Ajax.call([{methodname: 'local_kursassistent_create_backup', args: {courseid: courseid}}])[0]
                    .then(function(antwort) {
                        if (antwort.queued) {
                            ueberwacheAuftrag('sicherung', $meldung, true, aktualisiere);
                            return null;
                        }
                        $meldung.append($('<div>', {'class': 'alert alert-success', text: 'Die Sicherung wurde erstellt.'}));
                        aktualisiere();
                        return null;
                    })
                    .fail(function() {
                        $meldung.append($('<div>', {'class': 'alert alert-danger', text: 'Die Sicherung ist fehlgeschlagen.'}));
                    })
                    .always(function() {
                        $knopf.prop('disabled', false).text('Sicherung ohne Eingeschriebene erstellen');
                    });
            });
            var $zeile = $('<div>', {'class': 'd-flex align-items-center'});
            $zeile.append($knopf, erstelleHilfeIcon('kat_sicherung_help_title', 'kat_sicherung_help'));
            baueSicherungsliste($liste, daten);
            $panel.empty().append($zeile, $meldung, $liste);
            ueberwacheAuftrag('sicherung', $meldung, false, aktualisiere);
        }).fail(function() {
            zeigePanelFehler($panel, 'Die Sicherungen konnten nicht geladen werden.');
        });
    }

    /**
     * Ersetzt die untereinander liegenden Gruppen auf der Dashboard-Seite durch eine Knopfleiste.
     *
     * Wie bei Lernpfade und Übersicht ist immer genau ein Bereich sichtbar, beim ersten Aufruf der erste.
     *
     * @param {jQuery} $overlay Aufgebauter Assistent
     * @param {String} tab bausteine oder einrichtung
     */
    function baueBereichsleiste($overlay, tab) {
        var bereiche = [];
        var $beschreibung = $();
        if (tab === 'einrichtung') {
            var $inhalt = $overlay.find('.local-kursassistent-gruppeninhalt').first();
            $beschreibung = $('<p>', {'class': 'text-muted mb-2'});
            $inhalt.prepend($beschreibung);
            $overlay.find('.local-kursassistent-navitem[data-einrichtung]').each(function() {
                var $item = $(this);
                bereiche.push({
                    key: $item.attr('data-einrichtung'),
                    label: $item.children('span').last().text(),
                    $inhalt: $item,
                    text: EINRICHTUNGSTEXT[$item.attr('data-einrichtung')] || ''
                });
            });
            [
                {key: 'kurserstellung', label: 'Kurs erstellen', render: rendereKurserstellung},
                {key: 'sicherung', label: 'Kurs sichern', render: rendereSicherung}
            ].forEach(function(neu) {
                var $panel = $('<div>', {'class': 'local-kursassistent-bereichspanel d-none'});
                $inhalt.append($panel);
                bereiche.push({
                    key: neu.key,
                    label: neu.label,
                    $inhalt: $panel,
                    text: EINRICHTUNGSTEXT[neu.key],
                    render: neu.render
                });
            });
        } else {
            $overlay.find('.local-kursassistent-gruppe').each(function() {
                var $gruppe = $(this);
                bereiche.push({
                    key: $gruppe.attr('data-bereich'),
                    label: $gruppe.find('.local-kursassistent-gruppenheader .d-flex > span').first().text(),
                    $inhalt: $gruppe,
                    text: ''
                });
            });
        }
        if (bereiche.length === 0) {
            return;
        }
        // Die Überschriften der Gruppen bleiben als feste Überschrift mit Hilfesymbol stehen.
        $overlay.addClass('local-kursassistent-bereichsmodus');
        $overlay.find('.local-kursassistent-liste').off('click', '.local-kursassistent-gruppenheader');

        var $leiste = $('<div>', {
            'class': 'btn-group mb-3 local-kursassistent-bereichsleiste',
            role: 'group',
            'aria-label': 'Bereiche'
        });
        var waehle = function(key) {
            bereiche.forEach(function(bereich) {
                var aktiv = bereich.key === key;
                bereich.$inhalt.toggleClass('d-none', !aktiv);
                bereich.$knopf.toggleClass('active', aktiv).attr('aria-pressed', aktiv ? 'true' : 'false');
                if (aktiv && $beschreibung.length) {
                    $beschreibung.text(bereich.text);
                }
                if (aktiv && bereich.render && !bereich.gerendert) {
                    bereich.gerendert = true;
                    bereich.render(bereich.$inhalt);
                }
            });
        };
        bereiche.forEach(function(bereich) {
            bereich.$knopf = $('<button>', {
                type: 'button',
                'class': 'btn btn-outline-primary',
                'aria-pressed': 'false',
                'data-bereich-knopf': bereich.key,
                text: bereich.label
            });
            bereich.$knopf.on('click', function() {
                waehle(bereich.key);
            });
            $leiste.append(bereich.$knopf);
        });
        $overlay.find('.local-kursassistent-modal').prepend($leiste);
        waehle(bereiche[0].key);
    }

    /**
     * Wählt einen Bereich der Knopfleiste, ohne Leiste klappt sie die Gruppe mit der Bezeichnung auf.
     *
     * @param {jQuery} $overlay
     * @param {String} key Schlüssel des Bereichs
     * @param {String} bezeichnung Beschriftung der Gruppe im Fenster
     */
    function oeffneBereich($overlay, key, bezeichnung) {
        var $knopf = $overlay.find('[data-bereich-knopf="' + key + '"]');
        if ($knopf.length) {
            $knopf.trigger('click');
        } else {
            oeffneGruppe($overlay, bezeichnung);
        }
    }

    /**
     * Zeigt Bausteine oder Kurseinrichtung direkt auf der Dashboard-Seite statt in einem Fenster.
     *
     * @param {jQuery} $region Bereich der Seite
     * @param {String} tab bausteine oder einrichtung
     * @param {Function} [danach] Wird mit dem aufgebauten Bereich aufgerufen
     */
    function zeigeInline($region, tab, danach) {
        Ajax.call([{
            methodname: 'local_kursassistent_get_bausteine',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            var $overlay = baueModal(response);
            $overlay.addClass('local-kursassistent-inline local-kursassistent-inline-' + tab);
            $overlay.find('.local-kursassistent-gruppe').filter(function() {
                return $(this).attr('data-gruppe') !== tab;
            }).remove();
            // Kopfzeile mit Schließen-Knopf und der Fertig-Knopf gehören nur zum Fenster.
            $overlay.find('.local-kursassistent-header, .local-kursassistent-fertig').remove();
            if (tab === 'einrichtung') {
                $overlay.find('.local-kursassistent-footer').remove();
            }
            $overlay.find('.local-kursassistent-gruppeninhalt').removeClass('d-none');
            baueBereichsleiste($overlay, tab);
            $region.empty().append($overlay);
            if (danach) {
                danach($overlay);
            }
        }).fail(Notification.exception);
    }

    /**
     * Klappt die Gruppe mit der angegebenen Bezeichnung im Assistenten auf.
     *
     * @param {jQuery} $overlay
     * @param {String} bezeichnung Beschriftung der Gruppe
     */
    function oeffneGruppe($overlay, bezeichnung) {
        var $header = $overlay.find('.local-kursassistent-gruppenheader').filter(function() {
            return $(this).text().indexOf(bezeichnung) !== -1;
        }).first();
        if ($header.next('.local-kursassistent-gruppeninhalt').hasClass('d-none')) {
            $header.trigger('click');
        }
    }

    /**
     * Zeigt nach der Rückkehr von der Kurseinstellung oder der Kursvorlage die Gruppe
     * Kurseinrichtung. Nach der Kursvorlage bestätigt eine Meldung die Übernahme.
     *
     * Nach den Kurseinstellungen gibt es keine Meldung, weil die Seite von Moodle keinen
     * Hinweis auf das Speichern mitgibt.
     *
     * @param {jQuery} $overlay
     * @param {Object} rueckkehr Gemerkte Daten
     * @param {String|null} ergebnis Wert des Parameters kaergebnis aus der Adresse
     */
    function zeigeEinrichtungRueckkehr($overlay, rueckkehr, ergebnis) {
        oeffneBereich($overlay, rueckkehr.art === 'vorlage' ? 'vorlage' : 'kursformat', 'Kurseinrichtung');
        if (rueckkehr.art === 'vorlage' && ergebnis === 'vorlage') {
            zeigeMeldung($overlay, 'Die Kursvorlage wurde übernommen.', 'erfolg');
        }
    }

    /**
     * Zeigt nach der Rückkehr von der Dateiauswahl den Bereich, in dem es weitergeht.
     *
     * Der Zielabschnitt ist wieder der zuletzt gewählte, die Gruppe Lernmaterial ist geöffnet,
     * und bei erfolgreichem Einfügen bestätigt eine Meldung den Baustein.
     *
     * @param {jQuery} $overlay
     * @param {Object} rueckkehr Gemerkte Daten
     * @param {String|null} ergebnis Wert des Parameters kaergebnis aus der Adresse
     */
    function zeigeDateiRueckkehr($overlay, rueckkehr, ergebnis) {
        var $abschnitt = $overlay.find('.local-kursassistent-section');
        $abschnitt.val(String(rueckkehr.sectionnum));
        oeffneBereich($overlay, 'material', 'Lernmaterial');

        if (ergebnis === 'datei') {
            zeigeMeldung($overlay, 'Der Baustein „' + rueckkehr.titel + '“ wurde in „' +
                $abschnitt.find('option:selected').text() + '“ eingefügt.', 'erfolg');
        }
    }

    /**
     * Wertet die Rückkehr von einer Seite außerhalb des Assistenten aus.
     *
     * Nach dem Formular einer Aktivität geht der Assistent direkt in die Übersicht und markiert
     * die neue Aktivität, nach der Dateiauswahl zeigt er den Bereich Lernmaterial, und nach
     * den Kurseinstellungen oder der Kursvorlage die Kurseinrichtung.
     *
     * @param {jQuery} $overlay
     * @param {Object} rueckkehr Gemerkte Daten
     * @param {String|null} ergebnis Wert des Parameters kaergebnis aus der Adresse
     */
    function zeigeRueckkehrErgebnis($overlay, rueckkehr, ergebnis) {
        if (rueckkehr.art === 'datei') {
            zeigeDateiRueckkehr($overlay, rueckkehr, ergebnis);
            return;
        }
        if (rueckkehr.art === 'kursformat' || rueckkehr.art === 'vorlage') {
            zeigeEinrichtungRueckkehr($overlay, rueckkehr, ergebnis);
            return;
        }
        if (!rueckkehr.vorher) {
            return;
        }
        rueckkehrNeu = {vorher: rueckkehr.vorher, titel: rueckkehr.titel};
        oeffneSubpanel($overlay, 'uebersicht');
    }

    /**
     * Ermittelt die Aktivität, die seit dem Wechsel zum Moodle-Formular neu im Kurs ist.
     *
     * Der Merker wird dabei verbraucht, damit spätere Aufbauten der Übersicht, etwa nach dem
     * Duplizieren, nicht erneut markieren.
     *
     * @param {Array} aktivitaeten Aktivitäten des Kurses
     * @return {Object|null} cmid, name und titel der neuen Aktivität, oder null
     */
    function verbraucheNeueAktivitaet(aktivitaeten) {
        var merker = rueckkehrNeu;
        rueckkehrNeu = null;
        if (!merker) {
            return null;
        }
        var neue = aktivitaeten.filter(function(a) {
            return merker.vorher.indexOf(a.cmid) === -1;
        });
        if (!neue.length) {
            return null;
        }
        var juengste = neue.reduce(function(a, b) {
            return b.cmid > a.cmid ? b : a;
        });
        return {cmid: juengste.cmid, name: juengste.name, titel: merker.titel};
    }

    /**
     * Markiert die neue Aktivität in der Übersicht und meldet, dass sie angelegt wurde.
     *
     * @param {jQuery} $container Panel mit der Übersichtstabelle
     * @param {Object} neu cmid, name und titel der neuen Aktivität
     */
    function markiereNeueAktivitaet($container, neu) {
        var $zeile = $container.find('.local-kursassistent-sortrow[data-cmid="' + neu.cmid + '"]');
        if ($zeile.length) {
            $zeile.addClass('local-kursassistent-neuzeile');
            $zeile.children('td').eq(1).append($('<span>', {
                'class': 'local-kursassistent-neumarke',
                text: 'neu'
            }));
            $zeile[0].scrollIntoView({block: 'nearest'});
        }
        zeigePanelMeldung($container, neu.titel + ' „' + neu.name +
            '“ wurde angelegt. Hier stellst du die Aktivität weiter ein.', 'erfolg');
    }

    /**
     * Wechselt zu einer anderen Seite und warnt vorher, falls noch Eingaben offen sind.
     *
     * @param {jQuery} $overlay
     * @param {String} url Ziel-URL
     * @param {String} bausteinname Name des angeklickten Bausteins
     * @param {Function|undefined} vorWechsel Optionaler Schritt vor dem Wechsel; ruft die übergebene
     *     Funktion auf, sobald der Wechsel erfolgen darf
     */
    function navigiereMitWarnung($overlay, url, bausteinname, vorWechsel) {
        var gehe = function() {
            if (vorWechsel) {
                vorWechsel(function() {
                    window.location.href = url;
                });
                return;
            }
            window.location.href = url;
        };

        if (!hatOffeneEingaben($overlay)) {
            gehe();
            return;
        }

        var $panel = $('<div>', {'class': 'local-kursassistent-abfrage'});
        $panel.append($('<p>', {'class': 'font-weight-bold mb-1', text: 'Noch nicht eingefügte Eingaben'}));
        $panel.append($('<p>', {
            'class': 'small mb-3',
            text: 'Du hast Bausteine ausgewählt, die noch nicht eingefügt wurden. „' + bausteinname +
                '" öffnet eine neue Seite - deine Eingaben gehen dabei verloren, wenn sie nicht vorher eingefügt werden.'
        }));

        var $erst = $('<button>', {
            type: 'button',
            'class': 'btn btn-primary btn-sm d-block mb-2 local-kursassistent-abfrage-speichern',
            text: 'Erst einfügen, dann weiter'
        });
        var $ohne = $('<button>', {
            type: 'button',
            'class': 'btn btn-outline-secondary btn-sm d-block mb-2 local-kursassistent-abfrage-weiter',
            text: 'Ohne Speichern weiter'
        });
        var $ab = $('<button>', {
            type: 'button',
            'class': 'btn btn-link btn-sm d-block local-kursassistent-abfrage-abbrechen',
            text: 'Abbrechen'
        });
        $panel.append($erst, $ohne, $ab);

        $erst.on('click', function() {
            sendeAuswahl($overlay, gehe);
        });
        $ohne.on('click', gehe);
        $ab.on('click', function() {
            $panel.remove();
        });

        $overlay.find('.local-kursassistent-modal').append($panel);
        $panel[0].scrollIntoView({block: 'nearest'});
    }

    /**
     * Sammelt die Auswahl aus dem Modal und sendet sie an den Server.
     * Video-Uploads laufen separat (echter Datei-Upload), alles andere über
     * den bestehenden Batch-Webservice-Aufruf.
     *
     * @param {jQuery} $overlay
     * @param {Function} weiter Wird nach erfolgreichem Einfügen aufgerufen
     */
    function sendeAuswahl($overlay, weiter) {
        var sectionnum = parseInt($overlay.find('.local-kursassistent-section').val(), 10);
        var auswahl = [];
        var videouploads = [];
        var videoohneauswahl = false;

        $overlay.find('.local-kursassistent-checkbox:checked').each(function() {
            var typeid = parseInt($(this).data('typeid'), 10);
            var typ = $(this).data('typ');
            var inhalt = '';

            if (typ === 'text') {
                var text = $overlay.find('textarea[data-typeid="' + typeid + '"]').val() || '';
                inhalt = '<p>' + $('<div>').text(text).html() + '</p>';
                auswahl.push({typeid: typeid, inhalt: inhalt});
            } else if (typ === 'video') {
                if (!sammleVideo($overlay, typeid, auswahl, videouploads)) {
                    videoohneauswahl = true;
                }
            } else {
                inhalt = '<p class="text-muted">Inhalt wird nach Upload ergänzt.</p>';
                auswahl.push({typeid: typeid, inhalt: inhalt});
            }
        });

        if (videoohneauswahl) {
            Notification.alert('Hinweis',
                'Bitte wähle ein Video aus, lade eine Datei hoch oder gib einen Link ein.', 'OK');
            return;
        }

        if (auswahl.length === 0 && videouploads.length === 0) {
            Notification.alert('Hinweis', 'Bitte wähle mindestens einen Baustein aus.', 'OK');
            return;
        }

        var $submitBtn = $overlay.find('.local-kursassistent-submit');
        $submitBtn.prop('disabled', true).text('Wird verarbeitet …');

        var promises = [];

        if (auswahl.length > 0) {
            promises.push(Ajax.call([{
                methodname: 'local_kursassistent_insert_bausteine',
                args: {courseid: courseid, sectionnum: sectionnum, auswahl: auswahl}
            }])[0]);
        }

        videouploads.forEach(function(item) {
            promises.push(ladeVideoHoch(sectionnum, item.typeid, item.file, item.name, item.darstellung));
        });

        $.when.apply($, promises).done(function() {
            etwasEingefuegt = true;

            // Ergebnisse einsammeln: für interaktive Videos gibt es einen Link zum Editor der Fragen.
            var weiterlinks = [];
            Array.prototype.slice.call(arguments).forEach(function(r) {
                if (r && Array.isArray(r.erzeugt)) {
                    r.erzeugt.forEach(function(e) {
                        if (e.weiterurl) {
                            weiterlinks.push(e.weiterurl);
                        }
                    });
                }
            });

            var anzahl = auswahl.length + videouploads.length;
            zeigeMeldung($overlay, anzahl === 1
                ? 'Ein Baustein wurde eingefügt.'
                : anzahl + ' Bausteine wurden eingefügt.', 'erfolg');
            weiterlinks.forEach(function(url) {
                $overlay.find('.local-kursassistent-meldung').append(' ', $('<a>', {
                    href: url,
                    target: '_blank',
                    rel: 'noopener',
                    text: 'Fragen im interaktiven Video anlegen'
                }));
            });

            // Haken loesen, Eingaben aber stehen lassen: die Lehrkraft sieht weiterhin,
            // was sie geschrieben hat, ein zweiter Klick erzeugt aber nicht versehentlich
            // eine Dublette. Wer bewusst einen weiteren Baustein will, hakt erneut an.
            $overlay.find('.local-kursassistent-checkbox:checked').each(function() {
                var $cb = $(this);
                $cb.prop('checked', false);
                var typeid = $cb.data('typeid');
                $overlay.find('[data-typeid="' + typeid + '"]')
                    .not('.local-kursassistent-checkbox').addClass('d-none');
                var $zeile = $cb.closest('.local-kursassistent-item');
                if (!$zeile.find('.local-kursassistent-eingefuegt').length) {
                    $zeile.append($('<span>', {
                        'class': 'local-kursassistent-eingefuegt',
                        text: 'bereits eingefügt'
                    }));
                }
            });

            $submitBtn.prop('disabled', false).text('Bausteine einfügen');

            if (typeof weiter === 'function') {
                weiter();
            }
        }).fail(function(error) {
            $submitBtn.prop('disabled', false).text('Bausteine einfügen');
            Notification.alert('Fehler beim Einfügen',
                'Mindestens ein Baustein konnte nicht eingefügt werden: ' + (error || 'unbekannter Fehler'), 'OK');
        });
    }

    // ---------------------------------------------------------------
    // Abschluss & Voraussetzungen: Subpanel-Logik
    // ---------------------------------------------------------------

    /**
     * Öffnet ein Subpanel (Abschluss, Voraussetzungen, Lernpfad, Übersicht).
     * Versteckt das Hauptmodal und zeigt stattdessen das Subpanel.
     *
     * @param {jQuery} $overlay
     * @param {String} panelKey
     */
    function oeffneSubpanel($overlay, panelKey) {
        var $modal = $overlay.find('.local-kursassistent-modal');
        var $subpanel = $modal.find('.local-kursassistent-subpanel');

        // Hauptinhalt verstecken.
        $modal.find('.local-kursassistent-liste, .local-kursassistent-sectionrow, .local-kursassistent-meldung')
            .closest('.mb-3').addClass('local-kursassistent-hauptinhalt-hidden');
        $modal.find('.local-kursassistent-liste').addClass('d-none');
        $modal.find('.local-kursassistent-submit, .local-kursassistent-fertig').addClass('d-none');
        $modal.children('.mb-3').addClass('d-none');

        $subpanel.empty().removeClass('d-none');

        // Zurück-Button.
        var $zurueck = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary mb-3 local-kursassistent-zurueck',
            text: '← Zurück'
        });
        $zurueck.on('click', function() {
            schliesseSubpanel($overlay);
        });
        $subpanel.append($zurueck);

        // Abschnittsvorlagen und Statistik haben eigene Datenquellen.
        if (panelKey === 'abschnittsvorlagen') {
            rendereAbschnittsvorlagenPanel($subpanel, $overlay);
            return;
        }
        if (panelKey === 'statistik') {
            rendereStatistikPanel($subpanel);
            return;
        }

        // Lade-Indikator.
        var $loader = $('<div>', {'class': 'text-center py-3'});
        $loader.append($('<span>', {'class': 'text-muted', text: 'Lade Aktivitäten …'}));
        $subpanel.append($loader);

        // Aktivitäten vom Server laden.
        Ajax.call([{
            methodname: 'local_kursassistent_get_course_activities',
            args: {courseid: courseid, textfelder: panelKey === 'uebersicht'}
        }])[0].done(function(response) {
            $loader.remove();

            if (!response.completionenabled && panelKey !== 'uebersicht') {
                $subpanel.append($('<div>', {
                    'class': 'alert alert-warning',
                    text: 'Die Abschlussverfolgung ist in diesem Kurs nicht aktiviert. ' +
                        'Bitte aktiviere sie zuerst in den Kurseinstellungen.'
                }));
                var $linkBtn = $('<a>', {
                    href: M.cfg.wwwroot + '/course/edit.php?id=' + courseid,
                    'class': 'btn btn-primary btn-sm mt-2',
                    text: 'Kurseinstellungen öffnen'
                });
                $subpanel.append($linkBtn);
                return;
            }

            switch (panelKey) {
                case 'abschluss':
                    rendereAbschlussPanel($subpanel, response);
                    break;
                case 'voraussetzungen':
                    rendereVoraussetzungenPanel($subpanel, response);
                    break;
                case 'lernpfad':
                    rendereLernpfadPanel($subpanel, response);
                    break;
                case 'uebersicht':
                    rendereUebersichtPanel($subpanel, response);
                    break;
            }
        }).fail(function() {
            $loader.remove();
            $subpanel.append($('<div>', {
                'class': 'alert alert-danger',
                text: 'Aktivitäten konnten nicht geladen werden.'
            }));
        });
    }

    /**
     * Schließt das Subpanel und zeigt den Hauptinhalt des Modals wieder an.
     *
     * @param {jQuery} $overlay
     */
    function schliesseSubpanel($overlay) {
        var $modal = $overlay.find('.local-kursassistent-modal');
        $modal.find('.local-kursassistent-subpanel').addClass('d-none').empty();
        $modal.find('.local-kursassistent-liste').removeClass('d-none');
        $modal.find('.local-kursassistent-submit, .local-kursassistent-fertig').removeClass('d-none');
        $modal.children('.mb-3').removeClass('d-none');
        // Die beim Öffnen gesetzte !important-Klasse wieder entfernen.
        $modal.find('.local-kursassistent-hauptinhalt-hidden').removeClass('local-kursassistent-hauptinhalt-hidden');
    }

    /**
     * Rendert das Panel für Abschlussverfolgung.
     *
     * @param {jQuery} $container
     * @param {Object} response Server-Antwort mit activities
     */
    function rendereAbschlussPanel($container, response) {
        $container.append($('<h5>', {text: 'Abschlussverfolgung'}));
        $container.append($('<p>', {
            'class': 'small text-muted mb-3',
            text: 'Lege fest, wie der Abschluss von Aktivitäten erfasst wird.'
        }));

        if (response.activities.length === 0) {
            $container.append($('<p>', {'class': 'text-muted', text: 'Keine Aktivitäten im Kurs gefunden.'}));
            return;
        }

        // Massenaktionen.
        var $massenzeile = $('<div>', {'class': 'd-flex gap-2 mb-3', style: 'gap:8px'});
        var massenButtons = [
            {label: 'Alle manuell', value: 1},
            {label: 'Alle automatisch', value: 2},
            {label: 'Alle deaktivieren', value: 0},
        ];
        massenButtons.forEach(function(mb) {
            var $btn = $('<button>', {
                type: 'button',
                'class': 'btn btn-sm btn-outline-secondary',
                text: mb.label
            });
            $btn.on('click', function() {
                $container.find('.local-kursassistent-completion-select').each(function() {
                    var $wahl = $(this);
                    if ($wahl.find('option[value="' + mb.value + '"]').length) {
                        $wahl.val(mb.value).trigger('change');
                    }
                });
            });
            $massenzeile.append($btn);
        });
        $container.append($massenzeile);

        // Ursprüngliche Werte merken, um nur Änderungen zu senden.
        var originalValues = {};
        response.activities.forEach(function(act) {
            originalValues[act.cmid] = {
                completion: act.completion,
                completionview: act.completionview || 0,
                completionsubmit: act.completionsubmit || 0,
                completiongrade: act.completiongrade || 0,
                completionpassgrade: act.completionpassgrade || 0
            };
        });

        // Aktivitäts-Liste.
        var $liste = $('<div>', {'class': 'local-kursassistent-av-liste'});
        var lastSection = -1;

        response.activities.forEach(function(act) {
            if (act.sectionnum !== lastSection) {
                $liste.append($('<div>', {
                    'class': 'local-kursassistent-av-sectionheader',
                    text: act.sectionname
                }));
                lastSection = act.sectionnum;
            }

            var $row = $('<div>', {'class': 'local-kursassistent-av-row local-kursassistent-av-row-wrap', 'data-cmid': act.cmid});
            $row.append($('<span>', {'class': 'local-kursassistent-av-name', text: act.name}));

            var $select = $('<select>', {
                'class': 'form-control form-control-sm local-kursassistent-completion-select',
                'data-cmid': act.cmid
            });
            $select.append($('<option>', {value: 0, text: 'Keine', selected: act.completion === 0}));
            $select.append($('<option>', {value: 1, text: 'Manuell', selected: act.completion === 1}));
            // Textfelder (Datei, Bild, Video) kennen keinen automatischen Abschluss.
            if (act.autocompletion !== false) {
                $select.append($('<option>', {value: 2, text: 'Automatisch', selected: act.completion === 2}));
            }
            $row.append($select);

            // Sub-Optionen für automatischen Abschluss.
            var $subopts = $('<div>', {'class': 'local-kursassistent-av-subopts'});
            var $cbView = $('<label>', {'class': 'local-kursassistent-av-subopt small'});
            var $cbViewInput = $('<input>', {
                type: 'checkbox',
                'class': 'local-kursassistent-completionview mr-1',
                'data-cmid': act.cmid,
                checked: act.completionview === 1
            });
            $cbView.append($cbViewInput, 'Bei Ansicht');

            var $cbSubmit = $('<label>', {'class': 'local-kursassistent-av-subopt small'});
            var $cbSubmitInput = $('<input>', {
                type: 'checkbox',
                'class': 'local-kursassistent-completionsubmit mr-1',
                'data-cmid': act.cmid,
                checked: act.completionsubmit === 1
            });
            $cbSubmit.append($cbSubmitInput, 'Bei Abgabe');

            var $cbReqGrade = $('<label>', {'class': 'local-kursassistent-av-subopt small'});
            var $cbReqGradeInput = $('<input>', {
                type: 'checkbox',
                'class': 'local-kursassistent-completiongrade mr-1',
                'data-cmid': act.cmid,
                checked: act.completiongrade === 1
            });
            $cbReqGrade.append($cbReqGradeInput, 'Bewertung erhalten');

            var $cbGrade = $('<label>', {'class': 'local-kursassistent-av-subopt small'});
            var $cbGradeInput = $('<input>', {
                type: 'checkbox',
                'class': 'local-kursassistent-completionpassgrade mr-1',
                'data-cmid': act.cmid,
                checked: act.completionpassgrade === 1
            });
            $cbGrade.append($cbGradeInput, 'Bei Bestehen');
            $subopts.append($cbView, $cbSubmit, $cbReqGrade, $cbGrade);

            // Nur sichtbar wenn Automatisch ausgewählt ist.
            if (act.completion !== 2) {
                $subopts.addClass('d-none');
            }
            $row.append($subopts);

            // Toggle Sub-Optionen bei Änderung.
            $select.on('change', function() {
                if (parseInt($(this).val(), 10) === 2) {
                    $subopts.removeClass('d-none');
                } else {
                    $subopts.addClass('d-none');
                }
            });

            $liste.append($row);
        });

        $container.append($liste);

        // Speichern-Button.
        var $speichern = $('<button>', {
            type: 'button',
            'class': 'btn btn-primary mt-3',
            text: 'Änderungen speichern'
        });
        $speichern.on('click', function() {
            var updates = [];
            $container.find('.local-kursassistent-completion-select').each(function() {
                var $sel = $(this);
                var cmid = parseInt($sel.data('cmid'), 10);
                var completion = parseInt($sel.val(), 10);
                var entry = {cmid: cmid, completion: completion};
                if (completion === 2) {
                    var $row = $sel.closest('.local-kursassistent-av-row');
                    entry.completionview = $row.find('.local-kursassistent-completionview').is(':checked') ? 1 : 0;
                    entry.completionsubmit = $row.find('.local-kursassistent-completionsubmit').is(':checked') ? 1 : 0;
                    entry.completiongrade = $row.find('.local-kursassistent-completiongrade').is(':checked') ? 1 : 0;
                    entry.completionpassgrade = $row.find('.local-kursassistent-completionpassgrade').is(':checked') ? 1 : 0;
                } else {
                    entry.completionview = 0;
                    entry.completionsubmit = 0;
                    entry.completiongrade = 0;
                    entry.completionpassgrade = 0;
                }

                // Nur geänderte Aktivitäten senden.
                var orig = originalValues[cmid];
                if (orig &&
                    entry.completion === orig.completion &&
                    entry.completionview === orig.completionview &&
                    entry.completionsubmit === orig.completionsubmit &&
                    entry.completiongrade === orig.completiongrade &&
                    entry.completionpassgrade === orig.completionpassgrade) {
                    return; // Keine Änderung — überspringen.
                }
                updates.push(entry);
            });

            // Nichts geändert → Hinweis statt API-Aufruf.
            if (updates.length === 0) {
                $container.find('.local-kursassistent-meldung').remove();
                $container.append($('<div>', {
                    'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                    text: 'Keine Änderungen vorgenommen.'
                }));
                return;
            }

            $speichern.prop('disabled', true).text('Speichert …');

            Ajax.call([{
                methodname: 'local_kursassistent_set_completion',
                args: {courseid: courseid, updates: updates}
            }])[0].done(function(res) {
                $speichern.prop('disabled', false).text('Änderungen speichern');
                if (res.success) {
                    etwasEingefuegt = true;
                    // Ursprüngliche Werte aktualisieren, damit erneutes Speichern korrekt vergleicht.
                    updates.forEach(function(sent) {
                        originalValues[sent.cmid] = {
                            completion: sent.completion,
                            completionview: sent.completionview,
                            completionsubmit: sent.completionsubmit,
                            completiongrade: sent.completiongrade,
                            completionpassgrade: sent.completionpassgrade
                        };
                    });
                    var $msg = $('<div>', {
                        'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                        text: res.updated.length + ' Aktivität(en) aktualisiert.'
                    });
                    $container.find('.local-kursassistent-meldung').remove();
                    $container.append($msg);
                } else {
                    Notification.alert('Hinweis', res.message, 'OK');
                }
            }).fail(function() {
                $speichern.prop('disabled', false).text('Änderungen speichern');
                Notification.alert('Fehler', 'Die Einstellungen konnten nicht gespeichert werden.', 'OK');
            });
        });
        $container.append($speichern);
    }

    /**
     * Rendert das Panel für Voraussetzungen.
     *
     * @param {jQuery} $container
     * @param {Object} response
     */
    function rendereVoraussetzungenPanel($container, response) {
        $container.append($('<h5>', {text: 'Voraussetzungen'}));
        $container.append($('<p>', {
            'class': 'small text-muted mb-3',
            text: 'Lege fest, welche Bedingung erfüllt sein muss, bevor eine Aktivität zugänglich wird: ' +
                'Abschluss einer anderen Aktivität oder eine Mindestbewertung.'
        }));

        if (response.activities.length === 0) {
            $container.append($('<p>', {'class': 'text-muted', text: 'Keine Aktivitäten im Kurs gefunden.'}));
            return;
        }

        var $liste = $('<div>', {'class': 'local-kursassistent-av-liste'});
        var lastSection = -1;

        response.activities.forEach(function(act) {
            if (act.sectionnum !== lastSection) {
                $liste.append($('<div>', {
                    'class': 'local-kursassistent-av-sectionheader',
                    text: act.sectionname
                }));
                lastSection = act.sectionnum;
            }

            var $row = $('<div>', {'class': 'local-kursassistent-av-row local-kursassistent-va-row', 'data-cmid': act.cmid});
            var $nameCol = $('<div>', {'class': 'local-kursassistent-va-name'});
            $nameCol.append($('<span>', {text: act.name}));

            // Bestehende Voraussetzungen anzeigen (Abschluss + Bewertung).
            var relevantRestrictions = act.restrictions.filter(function(r) {
                return r.type === 'completion' || r.type === 'grade';
            });
            if (relevantRestrictions.length > 0) {
                relevantRestrictions.forEach(function(r) {
                    var badgeClass = r.type === 'grade'
                        ? 'badge badge-warning local-kursassistent-va-badge'
                        : 'badge badge-info local-kursassistent-va-badge';
                    var prefix = r.type === 'grade' ? '★ ' : '← ';
                    var badgeText = prefix + (r.cmname || r.description);
                    if (r.type === 'grade' && r.description) {
                        badgeText = '★ ' + r.description;
                    }
                    var $badge = $('<span>', {'class': badgeClass, text: badgeText});
                    var $removeBtn = $('<button>', {
                        type: 'button',
                        'class': 'local-kursassistent-va-remove',
                        title: 'Entfernen',
                        'data-cmid': act.cmid,
                        'data-rtype': r.type
                    }).html('&times;');
                    $removeBtn.on('click', function(e) {
                        e.stopPropagation();
                        setzeVoraussetzung(act.cmid, 0, $row, response, r.type);
                    });
                    $badge.append($removeBtn);
                    $nameCol.append($badge);
                });
            }

            $row.append($nameCol);

            // Bedingungstyp-Auswahl.
            var $controls = $('<div>', {'class': 'local-kursassistent-va-controls'});

            var $typeSelect = $('<select>', {
                'class': 'form-control form-control-sm local-kursassistent-va-typeselect',
                'data-cmid': act.cmid
            });
            $typeSelect.append($('<option>', {value: 'completion', text: 'Abschluss'}));
            $typeSelect.append($('<option>', {value: 'grade', text: 'Bewertung'}));

            // Aktivitäts-Dropdown.
            var $actSelect = $('<select>', {
                'class': 'form-control form-control-sm local-kursassistent-va-select',
                'data-cmid': act.cmid
            });
            $actSelect.append($('<option>', {value: 0, text: '-- Keine --'}));
            response.activities.forEach(function(other) {
                if (other.cmid !== act.cmid) {
                    $actSelect.append($('<option>', {value: other.cmid, text: other.name}));
                }
            });

            // Mindestbewertung-Eingabe (nur für Bewertung sichtbar).
            var $mingradeInput = $('<input>', {
                type: 'number',
                'class': 'form-control form-control-sm local-kursassistent-va-mingrade d-none',
                min: 0, max: 100, value: 50,
                placeholder: '%',
                title: 'Mindestbewertung in %'
            });

            // Vorhandene Werte vorauswählen.
            var completionRestrictions = relevantRestrictions.filter(function(r) {
                return r.type === 'completion';
            });
            if (completionRestrictions.length > 0) {
                $actSelect.val(completionRestrictions[0].cmid);
            }

            // Toggle Mindestbewertung-Feld.
            $typeSelect.on('change', function() {
                if ($(this).val() === 'grade') {
                    $mingradeInput.removeClass('d-none');
                } else {
                    $mingradeInput.addClass('d-none');
                }
            });

            $actSelect.on('change', function() {
                var reqcmid = parseInt($(this).val(), 10);
                var rtype = $typeSelect.val();
                var mingrade = parseFloat($mingradeInput.val()) || 50;
                setzeVoraussetzung(act.cmid, reqcmid, $row, response, rtype, mingrade);
            });

            $controls.append($typeSelect, $actSelect, $mingradeInput);
            $row.append($controls);

            $liste.append($row);
        });

        $container.append($liste);
    }

    /**
     * Setzt/entfernt eine Voraussetzung via AJAX.
     *
     * @param {Number} cmid
     * @param {Number} requiredcmid
     * @param {jQuery} $row
     * @param {Object} response
     * @param {String} restrictiontype 'completion' oder 'grade'
     * @param {Number} mingrade Mindestbewertung in % (nur bei grade)
     */
    function setzeVoraussetzung(cmid, requiredcmid, $row, response, restrictiontype, mingrade) {
        restrictiontype = restrictiontype || 'completion';
        mingrade = mingrade || 50;
        $row.css('opacity', 0.5);

        Ajax.call([{
            methodname: 'local_kursassistent_set_restriction',
            args: {
                courseid: courseid,
                cmid: cmid,
                requiredcmid: requiredcmid,
                restrictiontype: restrictiontype,
                mingrade: mingrade
            }
        }])[0].done(function() {
            etwasEingefuegt = true;
            $row.css('opacity', 1);

            // Badges des jeweiligen Typs aktualisieren.
            $row.find('.local-kursassistent-va-badge').filter(function() {
                // Beim Entfernen (requiredcmid=0) nur Badges des gleichen Typs entfernen.
                if (requiredcmid > 0) {
                    return $(this).closest('[data-rtype]').length === 0 ||
                        $(this).find('[data-rtype="' + restrictiontype + '"]').length > 0;
                }
                return $(this).find('[data-rtype="' + restrictiontype + '"]').length > 0;
            }).remove();

            // Einfacher: alle Badges des Typs entfernen und neu aufbauen.
            $row.find('.local-kursassistent-va-remove[data-rtype="' + restrictiontype + '"]')
                .closest('.local-kursassistent-va-badge').remove();

            if (requiredcmid > 0) {
                var targetName = '';
                response.activities.forEach(function(a) {
                    if (a.cmid === requiredcmid) {
                        targetName = a.name;
                    }
                });
                var isGrade = restrictiontype === 'grade';
                var badgeClass = isGrade
                    ? 'badge badge-warning local-kursassistent-va-badge'
                    : 'badge badge-info local-kursassistent-va-badge';
                var badgeText = isGrade
                    ? '★ ' + targetName + ' >= ' + Math.round(mingrade) + '%'
                    : '← ' + targetName;
                var $badge = $('<span>', {'class': badgeClass, text: badgeText});
                var $removeBtn = $('<button>', {
                    type: 'button',
                    'class': 'local-kursassistent-va-remove',
                    title: 'Entfernen',
                    'data-cmid': cmid,
                    'data-rtype': restrictiontype
                }).html('&times;');
                $removeBtn.on('click', function(e) {
                    e.stopPropagation();
                    setzeVoraussetzung(cmid, 0, $row, response, restrictiontype);
                });
                $badge.append($removeBtn);
                $row.find('.local-kursassistent-va-name').append($badge);
                $row.find('.local-kursassistent-va-select').val(requiredcmid);
            } else {
                $row.find('.local-kursassistent-va-select').val(0);
            }
        }).fail(function() {
            $row.css('opacity', 1);
            Notification.alert('Fehler', 'Die Voraussetzung konnte nicht gesetzt werden.', 'OK');
        });
    }

    /**
     * Rendert das Panel für Lernpfad.
     *
     * @param {jQuery} $container
     * @param {Object} response
     */
    function rendereLernpfadPanel($container, response) {
        $container.append($('<h5>', {text: 'Lernpfad erstellen'}));
        $container.append($('<p>', {
            'class': 'small text-muted mb-3',
            text: 'Erstelle einen linearen Lernpfad: Jede Aktivität wird erst freigeschaltet, ' +
                'wenn die vorherige abgeschlossen ist. ' +
                'Wähle die Aktivitäten aus und bringe sie ggf. in die gewünschte Reihenfolge.'
        }));

        if (response.activities.length < 2) {
            $container.append($('<p>', {
                'class': 'text-muted',
                text: 'Es werden mindestens zwei Aktivitäten benötigt.'
            }));
            return;
        }

        var $alleBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary mb-3',
            text: 'Alle auswählen'
        });
        $alleBtn.on('click', function() {
            $container.find('.local-kursassistent-lp-check').prop('checked', true);
        });
        $container.append($alleBtn);

        var $liste = $('<div>', {'class': 'local-kursassistent-av-liste local-kursassistent-lp-liste'});
        var lastSection = -1;

        response.activities.forEach(function(act) {
            if (act.sectionnum !== lastSection) {
                $liste.append($('<div>', {
                    'class': 'local-kursassistent-av-sectionheader',
                    text: act.sectionname
                }));
                lastSection = act.sectionnum;
            }

            var $row = $('<label>', {'class': 'local-kursassistent-av-row local-kursassistent-lp-row'});
            var $cb = $('<input>', {
                type: 'checkbox',
                'class': 'local-kursassistent-lp-check mr-2',
                value: act.cmid
            });
            $row.append($cb, $('<span>', {text: act.name}));
            $liste.append($row);
        });

        $container.append($liste);

        // Optionen-Bereich.
        var $optionen = $('<div>', {'class': 'local-kursassistent-lp-optionen mt-3 mb-2'});

        // 1. Abschluss aktivieren.
        var $completionCheck = $('<label>', {'class': 'small d-flex align-items-center', style: 'gap:6px'});
        var $completionCb = $('<input>', {type: 'checkbox', checked: true, 'class': 'local-kursassistent-lp-completion'});
        $completionCheck.append($completionCb, 'Abschluss automatisch aktivieren, falls nötig');
        $optionen.append($completionCheck);

        // 2. Abschlussart (nur sichtbar wenn Checkbox aktiv).
        var $completionTypeRow = $('<div>', {'class': 'small d-flex align-items-center mt-1 ml-3', style: 'gap:6px'});
        $completionTypeRow.append($('<span>', {text: 'Art:'}));
        var $completionTypeSelect = $('<select>', {
            'class': 'form-control form-control-sm local-kursassistent-lp-completiontype',
            style: 'width:180px'
        });
        $completionTypeSelect.append($('<option>', {value: 'manual', text: 'Manuell'}));
        $completionTypeSelect.append($('<option>', {value: 'view', text: 'Automatisch (bei Ansicht)'}));
        $completionTypeSelect.append($('<option>', {value: 'passgrade', text: 'Automatisch (bei Bestehen)'}));
        $completionTypeRow.append($completionTypeSelect);
        $optionen.append($completionTypeRow);

        $completionCb.on('change', function() {
            if ($(this).is(':checked')) {
                $completionTypeRow.removeClass('d-none');
            } else {
                $completionTypeRow.addClass('d-none');
            }
        });

        // 3. Verkettungstyp.
        var $chainRow = $('<div>', {'class': 'small d-flex align-items-center mt-2', style: 'gap:6px'});
        $chainRow.append($('<span>', {text: 'Verkettung über:'}));
        var $chainSelect = $('<select>', {
            'class': 'form-control form-control-sm local-kursassistent-lp-chaintype',
            style: 'width:150px'
        });
        $chainSelect.append($('<option>', {value: 'completion', text: 'Abschluss'}));
        $chainSelect.append($('<option>', {value: 'grade', text: 'Bewertung'}));
        $chainRow.append($chainSelect);

        // Mindestbewertung (nur bei Bewertung sichtbar).
        var $mingradeInput = $('<input>', {
            type: 'number',
            'class': 'form-control form-control-sm local-kursassistent-lp-mingrade d-none',
            min: 0, max: 100, value: 50,
            style: 'width:70px',
            title: 'Mindestbewertung in %'
        });
        var $mingradeLabel = $('<span>', {'class': 'local-kursassistent-lp-mingrade-label d-none', text: '%'});
        $chainRow.append($mingradeInput, $mingradeLabel);

        $chainSelect.on('change', function() {
            if ($(this).val() === 'grade') {
                $mingradeInput.removeClass('d-none');
                $mingradeLabel.removeClass('d-none');
            } else {
                $mingradeInput.addClass('d-none');
                $mingradeLabel.addClass('d-none');
            }
        });

        $optionen.append($chainRow);
        $container.append($optionen);

        var $erstellen = $('<button>', {
            type: 'button',
            'class': 'btn btn-primary',
            text: 'Lernpfad erstellen'
        });
        $erstellen.on('click', function() {
            var cmids = [];
            $container.find('.local-kursassistent-lp-check:checked').each(function() {
                cmids.push(parseInt($(this).val(), 10));
            });
            if (cmids.length < 2) {
                Notification.alert('Hinweis', 'Bitte wähle mindestens zwei Aktivitäten aus.', 'OK');
                return;
            }

            var setcompletion = $container.find('.local-kursassistent-lp-completion').is(':checked');
            var completiontype = $container.find('.local-kursassistent-lp-completiontype').val() || 'manual';
            var chaintype = $container.find('.local-kursassistent-lp-chaintype').val() || 'completion';
            var mingrade = parseFloat($container.find('.local-kursassistent-lp-mingrade').val()) || 50;

            $erstellen.prop('disabled', true).text('Erstellt Lernpfad …');

            Ajax.call([{
                methodname: 'local_kursassistent_create_lernpfad',
                args: {
                    courseid: courseid,
                    cmids: cmids,
                    setcompletion: setcompletion,
                    completiontype: completiontype,
                    chaintype: chaintype,
                    mingrade: mingrade
                }
            }])[0].done(function(res) {
                $erstellen.prop('disabled', false).text('Lernpfad erstellen');
                if (res.success) {
                    etwasEingefuegt = true;
                    $container.find('.local-kursassistent-meldung').remove();
                    $container.append($('<div>', {
                        'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                        text: 'Lernpfad erstellt: ' + res.verknuepfungen.length + ' Verknüpfung(en) gesetzt.'
                    }));
                } else {
                    Notification.alert('Hinweis', res.message, 'OK');
                }
            }).fail(function() {
                $erstellen.prop('disabled', false).text('Lernpfad erstellen');
                Notification.alert('Fehler', 'Der Lernpfad konnte nicht erstellt werden.', 'OK');
            });
        });
        $container.append($erstellen);
    }

    /**
     * Zeigt einen Serverfehler mit der tatsächlichen Meldung an.
     *
     * Ohne das geht der Grund verloren und es bleibt nur ein allgemeiner Hinweis,
     * mit dem sich ein Problem nicht eingrenzen lässt.
     *
     * @param {Object} fehler Fehlerobjekt aus core/ajax
     * @param {String} fallback Text, wenn der Server keine Meldung liefert
     */
    function zeigeServerfehler(fehler, fallback) {
        var text = fallback;
        if (fehler && fehler.message) {
            text = fehler.message;
        }
        if (fehler && fehler.debuginfo) {
            text += ' (' + fehler.debuginfo + ')';
        }
        Notification.alert('Fehler', text, 'OK');
    }

    /**
     * Zwischenspeicher für Kompetenzbaum und Zuordnungen des Kurses.
     *
     * Wird einmal je Öffnen der Übersicht geladen, damit nicht für jede Zeile
     * eine eigene Abfrage nötig ist.
     */
    var kompetenzDaten = null;

    /**
     * Lädt Kompetenzbaum und Zuordnungen und baut die Spalte auf.
     *
     * @param {jQuery} $container Panel mit der Übersichtstabelle
     */
    function ladeKompetenzen($container) {
        Ajax.call([{
            methodname: 'local_kursassistent_get_competencies',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            kompetenzDaten = response;

            if (!response.available) {
                // Ohne Kompetenzraster bleibt die Spalte leer und unauffällig.
                $container.find('.local-kursassistent-kompspalte').text('');
                return;
            }

            zeigeKompetenzMarken($container);
        }).fail(function() {
            $container.find('.local-kursassistent-kompspalte').text('');
        });
    }

    /**
     * Sucht einen Deskriptor im geladenen Kompetenzbaum.
     *
     * @param {Number} descriptorid
     * @return {Object|null}
     */
    function findeDeskriptor(descriptorid) {
        if (!kompetenzDaten || !kompetenzDaten.topics) {
            return null;
        }
        var treffer = null;
        kompetenzDaten.topics.forEach(function(thema) {
            thema.descriptors.forEach(function(d) {
                if (d.descriptorid === descriptorid) {
                    treffer = d;
                }
            });
        });
        return treffer;
    }

    /**
     * Liefert die zugeordneten Deskriptor-IDs einer Aktivität.
     *
     * @param {Number} cmid
     * @return {Array}
     */
    function holeZuordnung(cmid) {
        if (!kompetenzDaten || !kompetenzDaten.assignments) {
            return [];
        }
        var gefunden = [];
        kompetenzDaten.assignments.forEach(function(z) {
            if (z.cmid === cmid) {
                gefunden = z.descriptorids;
            }
        });
        return gefunden;
    }

    /**
     * Liefert die Beschriftung einer Kompetenz für die Marke in der Übersicht.
     *
     * @param {Object|null} d Deskriptor, oder null wenn er im Kompetenzbaum fehlt
     * @param {Number} id Deskriptor-ID
     * @return {String}
     */
    function kompetenzBeschriftung(d, id) {
        if (!d) {
            return '#' + id;
        }
        return d.numbering ? d.numbering + ' ' + d.title : d.title;
    }

    /**
     * Schreibt die zugeordneten Kompetenzen als Marken in die Spalte.
     *
     * @param {jQuery} $container
     */
    function zeigeKompetenzMarken($container) {
        $container.find('.local-kursassistent-kompspalte').each(function() {
            var $zelle = $(this);
            if ($zelle.data('modname') === 'label') {
                // Bei Textfeldern mit Lernmaterial ergibt eine Kompetenzzuordnung keinen Sinn.
                $zelle.empty();
                return;
            }
            var cmid = parseInt($zelle.data('cmid'), 10);
            var ids = holeZuordnung(cmid);

            $zelle.empty();

            if (!ids.length) {
                $zelle.append($('<span>', {'class': 'text-muted small', text: 'keine'}));
            } else {
                ids.slice(0, 2).forEach(function(id) {
                    var beschriftung = kompetenzBeschriftung(findeDeskriptor(id), id);
                    $zelle.append($('<span>', {
                        'class': 'local-kursassistent-kompmarke',
                        title: beschriftung,
                        text: beschriftung
                    }));
                });
                if (ids.length > 2) {
                    $zelle.append($('<span>', {
                        'class': 'text-muted small ml-1',
                        text: '+' + (ids.length - 2)
                    }));
                }
            }

            $zelle.append($('<button>', {
                type: 'button',
                'class': 'btn btn-sm p-0 ml-1 local-kursassistent-komp-btn',
                'data-cmid': cmid,
                title: 'Kompetenzen zuordnen',
                text: '+'
            }));
        });
    }

    /**
     * Baut die Zeile einer einzelnen Kompetenz mit Auswahlfeld.
     *
     * Bereits zugeordnete Kompetenzen sind angehakt. Nimmt man den Haken heraus und
     * speichert, wird die Zuordnung entfernt.
     *
     * @param {Object} d Deskriptor
     * @param {Array} bereits Bereits zugeordnete Deskriptor-IDs
     * @return {jQuery}
     */
    function baueKompetenzZeile(d, bereits) {
        var $zeile = $('<label>', {'class': 'local-kursassistent-kompzeile'});
        var $haken = $('<input>', {
            type: 'checkbox',
            'class': 'local-kursassistent-kompauswahl',
            value: d.descriptorid
        });
        if (bereits.indexOf(d.descriptorid) !== -1) {
            $haken.prop('checked', true);
        }
        var text = (d.numbering ? d.numbering + ' ' : '') + d.title +
            (d.niveau ? ' (' + d.niveau + ')' : '');
        $zeile.append($haken, $('<span>', {text: text}));
        return $zeile;
    }

    /**
     * Baut den einklappbaren Block eines Kompetenzthemas.
     *
     * Themen mit bereits zugeordneten Kompetenzen sind zunächst aufgeklappt, alle
     * anderen eingeklappt, damit die Liste übersichtlich bleibt. Bei nur einem Thema
     * ist es immer aufgeklappt.
     *
     * @param {Object} thema Thema mit seinen Deskriptoren
     * @param {Array} bereits Bereits zugeordnete Deskriptor-IDs
     * @param {Boolean} immerOffen Thema von Anfang an aufklappen
     * @return {jQuery}
     */
    function baueKompetenzThema(thema, bereits, immerOffen) {
        var titel = thema.subject + ' – ' +
            (thema.numbering ? thema.numbering + ' ' : '') + thema.title;
        var zugeordnet = thema.descriptors.filter(function(d) {
            return bereits.indexOf(d.descriptorid) !== -1;
        }).length;
        var offen = immerOffen || zugeordnet > 0;

        var $block = $('<div>', {'class': 'local-kursassistent-kompblock'});
        var $kopf = $('<button>', {
            type: 'button',
            'class': 'local-kursassistent-kompthema',
            'aria-expanded': offen ? 'true' : 'false'
        });
        var $pfeil = $('<span>', {
            'class': 'local-kursassistent-gruppenpfeil',
            text: offen ? '▾' : '▸'
        });
        var $auswahlzahl = $('<span>', {
            'class': 'local-kursassistent-kompauswahlzahl',
            text: zugeordnet ? zugeordnet + ' ausgewählt' : ''
        });
        $kopf.append($pfeil, $('<span>', {'class': 'local-kursassistent-kompthematitel', text: titel}),
            $('<span>', {
                'class': 'local-kursassistent-kompanzahl',
                text: '(' + thema.descriptors.length + ')'
            }), $auswahlzahl);

        var $inhalt = $('<div>', {'class': 'local-kursassistent-kompinhalt' + (offen ? '' : ' d-none')});
        thema.descriptors.forEach(function(d) {
            $inhalt.append(baueKompetenzZeile(d, bereits));
        });

        $kopf.on('click', function() {
            var aufgeklappt = $inhalt.hasClass('d-none');
            $inhalt.toggleClass('d-none', !aufgeklappt);
            $pfeil.text(aufgeklappt ? '▾' : '▸');
            $kopf.attr('aria-expanded', aufgeklappt ? 'true' : 'false');
        });

        // Bei eingeklapptem Thema zeigt der Kopf, wie viele Kompetenzen gewählt sind.
        $inhalt.on('change', '.local-kursassistent-kompauswahl', function() {
            var anzahl = $inhalt.find('.local-kursassistent-kompauswahl:checked').length;
            $auswahlzahl.text(anzahl ? anzahl + ' ausgewählt' : '');
        });

        return $block.append($kopf, $inhalt);
    }

    /**
     * Liest die vollständige Auswahl aus dem Kompetenzdialog.
     *
     * @param {jQuery} $panel
     * @return {Array} Deskriptor-IDs aller angehakten Kompetenzen
     */
    function leseKompetenzAuswahl($panel) {
        var auswahl = [];
        $panel.find('.local-kursassistent-kompauswahl:checked').each(function() {
            auswahl.push(parseInt($(this).val(), 10));
        });
        return auswahl;
    }

    /**
     * Vergleicht die aktuelle Auswahl mit dem bisherigen Stand.
     *
     * @param {Array} bereits Bisher zugeordnete Deskriptor-IDs
     * @param {Array} auswahl Aktuell angehakte Deskriptor-IDs
     * @return {Object} Listen der neuen und der entfernten Deskriptor-IDs
     */
    function vergleicheKompetenzAuswahl(bereits, auswahl) {
        return {
            neu: auswahl.filter(function(id) {
                return bereits.indexOf(id) === -1;
            }),
            entfernt: bereits.filter(function(id) {
                return auswahl.indexOf(id) === -1;
            })
        };
    }

    /**
     * Zeigt im Dialog an, was beim Speichern hinzukommt oder wegfällt.
     *
     * @param {jQuery} $panel
     * @param {Array} bereits Bisher zugeordnete Deskriptor-IDs
     */
    function zeigeKompetenzAenderung($panel, bereits) {
        var unterschied = vergleicheKompetenzAuswahl(bereits, leseKompetenzAuswahl($panel));
        var teile = [];
        if (unterschied.neu.length) {
            teile.push(unterschied.neu.length + ' hinzufügen');
        }
        if (unterschied.entfernt.length) {
            teile.push(unterschied.entfernt.length + ' entfernen');
        }
        $panel.find('.local-kursassistent-kompaenderung')
            .text(teile.length ? 'Beim Speichern: ' + teile.join(', ') : '')
            .toggleClass('local-kursassistent-kompaenderung-warnung', unterschied.entfernt.length > 0);
    }

    /**
     * Öffnet den Auswahlbereich für die Kompetenzen einer Aktivität.
     *
     * @param {jQuery} $container
     * @param {Number} cmid
     */
    function oeffneKompetenzDialog($container, cmid) {
        $container.find('.local-kursassistent-komp-panel').remove();

        if (!kompetenzDaten || !kompetenzDaten.topics.length) {
            zeigePanelMeldung($container,
                'Für diesen Kurs sind noch keine Kompetenzen eingerichtet.', 'hinweis');
            return;
        }

        var bereits = holeZuordnung(cmid);
        var $panel = $('<div>', {'class': 'local-kursassistent-komp-panel'});
        $panel.append($('<p>', {'class': 'font-weight-bold mb-1', text: 'Kompetenzen zuordnen'}));
        $panel.append($('<p>', {
            'class': 'small text-muted mb-2',
            text: 'Die Auswahl wird als Exabis-Lernmaterial gespeichert und mit dieser ' +
                'Aktivität verknüpft. Sie erscheint anschliessend auch im Kompetenzraster. ' +
                'Angehakte Kompetenzen sind zugeordnet, nimm den Haken heraus, um eine ' +
                'Zuordnung zu entfernen. Mindestens eine Kompetenz muss zugeordnet bleiben.'
        }));

        var $baum = $('<div>', {'class': 'local-kursassistent-kompbaum'});
        var nurEinThema = kompetenzDaten.topics.length === 1;
        kompetenzDaten.topics.forEach(function(thema) {
            $baum.append(baueKompetenzThema(thema, bereits, nurEinThema));
        });
        $panel.append($baum);
        $panel.append($('<div>', {'class': 'small mt-2 local-kursassistent-kompaenderung'}));

        $baum.on('change', '.local-kursassistent-kompauswahl', function() {
            zeigeKompetenzAenderung($panel, bereits);
        });

        var $fuss = $('<div>', {'class': 'd-flex justify-content-end mt-2'});
        var $abbrechen = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-secondary mr-2 local-kursassistent-komp-abbrechen',
            text: 'Abbrechen'
        });
        var $speichern = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary local-kursassistent-komp-speichern',
            text: 'Zuordnung speichern'
        });
        $fuss.append($abbrechen, $speichern);
        $panel.append($fuss);

        $abbrechen.on('click', function() {
            $panel.remove();
        });

        $speichern.on('click', function() {
            var auswahl = leseKompetenzAuswahl($panel);
            var unterschied = vergleicheKompetenzAuswahl(bereits, auswahl);

            if (!auswahl.length) {
                zeigePanelMeldung($container,
                    'Mindestens eine Kompetenz muss zugeordnet bleiben.', 'hinweis');
                return;
            }
            if (!unterschied.neu.length && !unterschied.entfernt.length) {
                zeigePanelMeldung($container, 'Es gibt nichts zu speichern.', 'hinweis');
                return;
            }

            $speichern.prop('disabled', true).text('Wird gespeichert …');

            Ajax.call([{
                methodname: 'local_kursassistent_replace_competencies',
                args: {courseid: courseid, cmid: cmid, descriptorids: auswahl}
            }])[0].done(function() {
                $panel.remove();
                zeigePanelMeldung($container, 'Die Zuordnung wurde gespeichert.', 'erfolg');
                ladeKompetenzen($container);
            }).fail(function(fehler) {
                $speichern.prop('disabled', false).text('Zuordnung speichern');
                zeigeServerfehler(fehler, 'Die Kompetenzen konnten nicht zugeordnet werden.');
            });
        });

        $container.append($panel);
        $panel[0].scrollIntoView({block: 'nearest'});
    }

    /**
     * Aktiviert das Umsortieren der Aktivitäten per Ziehen.
     *
     * Nutzt Moodles core/sortable_list, damit Verhalten und Tastaturbedienung
     * denen der Kursseite entsprechen.
     *
     * @param {jQuery} $container Panel mit der Übersichtstabelle
     */
    function aktiviereSortierung($container) {
        var $tbody = $container.find('.local-kursassistent-uebersicht-table tbody');
        if (!$tbody.length) {
            return;
        }

        new SortableList($tbody, {
            moveHandlerSelector: '.local-kursassistent-griff'
        });

        $tbody.find('.local-kursassistent-sortrow').on(SortableList.EVENTS.DROP, function() {
            var $zeile = $(this);
            speichereReihenfolge($container, $zeile);
        });
    }

    /**
     * Speichert die neue Position einer verschobenen Aktivität.
     *
     * @param {jQuery} $container
     * @param {jQuery} $zeile Die verschobene Tabellenzeile
     */
    function speichereReihenfolge($container, $zeile) {
        var cmid = parseInt($zeile.data('cmid'), 10);

        // Abschnitt aus der vorausgehenden Abschnittszeile ableiten.
        var sectionnum = null;
        $zeile.prevAll('tr').each(function() {
            if (sectionnum !== null) {
                return;
            }
            var $vor = $(this);
            if ($vor.hasClass('local-kursassistent-section-row')) {
                sectionnum = parseInt($vor.find('.local-kursassistent-vis-toggle').data('id'), 10);
            }
        });
        if (sectionnum === null) {
            sectionnum = parseInt($zeile.data('sectionnum'), 10) || 0;
        }

        // Nachfolgende Aktivität bestimmen, vor die einsortiert wird.
        var beforecmid = 0;
        // Nur innerhalb des eigenen Abschnitts suchen. Am Abschnittsende darf nicht die erste
        // Aktivität des nächsten Abschnitts als Ziel dienen, sonst landet die Aktivität dort.
        var $naechste = $zeile.nextUntil('.local-kursassistent-section-row', '.local-kursassistent-sortrow').first();
        if ($naechste.length) {
            beforecmid = parseInt($naechste.data('cmid'), 10) || 0;
        }

        Ajax.call([{
            methodname: 'local_kursassistent_move_activity',
            args: {courseid: courseid, cmid: cmid, sectionnum: sectionnum, beforecmid: beforecmid}
        }])[0].done(function() {
            $zeile.data('sectionnum', sectionnum);
            zeigePanelMeldung($container, 'Die neue Reihenfolge wurde gespeichert.', 'erfolg');
        }).fail(function(fehler) {
            zeigeServerfehler(fehler, 'Die Reihenfolge konnte nicht gespeichert werden.');
        });
    }

    /**
     * Zeigt eine kurze Meldung oberhalb eines Panels an.
     *
     * @param {jQuery} $container
     * @param {String} text
     * @param {String} art 'erfolg' oder 'hinweis'
     */
    function zeigePanelMeldung($container, text, art) {
        $container.find('.local-kursassistent-panelmeldung').remove();
        $container.prepend($('<div>', {
            'class': 'local-kursassistent-panelmeldung local-kursassistent-meldung ' +
                'local-kursassistent-meldung-' + art,
            text: text
        }));
    }

    /**
     * Öffnet den Dialog zum Duplizieren einer Aktivität.
     *
     * @param {jQuery} $container
     * @param {Number} cmid
     * @param {String} name Name der Aktivität
     */
    function oeffneDuplizierenDialog($container, cmid, name) {
        $container.find('.local-kursassistent-dupl-panel').remove();

        var $panel = $('<div>', {'class': 'local-kursassistent-dupl-panel'});
        $panel.append($('<p>', {'class': 'font-weight-bold mb-1', text: 'Aktivität duplizieren'}));
        $panel.append($('<p>', {'class': 'small text-muted mb-3', text: name}));

        var gruppe = 'ka-dupl-ziel-' + cmid;

        var $optHier = $('<label>', {'class': 'local-kursassistent-dupl-option'});
        var $radioHier = $('<input>', {type: 'radio', name: gruppe, value: 'hier', checked: true});
        $optHier.append($radioHier, $('<span>').append(
            $('<span>', {'class': 'd-block', text: 'In diesen Kurs'}),
            $('<span>', {'class': 'small text-muted', text: 'Kopie landet direkt hinter dem Original'})
        ));

        var $optAnder = $('<label>', {'class': 'local-kursassistent-dupl-option'});
        var $radioAnder = $('<input>', {type: 'radio', name: gruppe, value: 'anderer'});
        $optAnder.append($radioAnder, $('<span>').append(
            $('<span>', {'class': 'd-block', text: 'In einen anderen Kurs'}),
            $('<span>', {'class': 'small text-muted', text: 'Nur Kurse, in denen du bearbeiten darfst'})
        ));

        var $zielBereich = $('<div>', {'class': 'local-kursassistent-dupl-ziel d-none'});
        var $kursSuche = $('<input>', {
            type: 'text',
            'class': 'form-control form-control-sm mb-2 local-kursassistent-dupl-suche',
            placeholder: 'Kurs suchen …'
        });
        var $kursListe = $('<select>', {
            'class': 'form-control form-control-sm mb-2 local-kursassistent-dupl-kurs',
            size: 5
        });
        var $abschnittListe = $('<select>', {
            'class': 'form-control form-control-sm local-kursassistent-dupl-abschnitt'
        });
        $zielBereich.append($kursSuche, $kursListe, $abschnittListe);

        var $fuss = $('<div>', {'class': 'd-flex justify-content-end mt-3'});
        var $abbrechen = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-secondary mr-2 local-kursassistent-dupl-abbrechen',
            text: 'Abbrechen'
        });
        var $starten = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary local-kursassistent-dupl-start',
            text: 'Duplizieren'
        });
        $fuss.append($abbrechen, $starten);

        $panel.append($optHier, $optAnder, $zielBereich, $fuss);
        $container.append($panel);

        $panel.find('input[type="radio"]').on('change', function() {
            var anderer = $radioAnder.is(':checked');
            $zielBereich.toggleClass('d-none', !anderer);
            if (anderer && !$kursListe.children().length) {
                ladeZielkurse($kursListe, $abschnittListe, '');
            }
        });

        var suchTimer = null;
        $kursSuche.on('input', function() {
            var begriff = $(this).val();
            window.clearTimeout(suchTimer);
            suchTimer = window.setTimeout(function() {
                ladeZielkurse($kursListe, $abschnittListe, begriff);
            }, 300);
        });

        $kursListe.on('change', function() {
            ladeZielabschnitte($abschnittListe, parseInt($(this).val(), 10));
        });

        $abbrechen.on('click', function() {
            $panel.remove();
        });

        $starten.on('click', function() {
            var zielkurs = 0;
            var zielabschnitt = -1;
            if ($radioAnder.is(':checked')) {
                zielkurs = parseInt($kursListe.val(), 10) || 0;
                zielabschnitt = parseInt($abschnittListe.val(), 10);
                if (!zielkurs) {
                    zeigePanelMeldung($container, 'Bitte zuerst einen Zielkurs auswählen.', 'hinweis');
                    return;
                }
            }
            fuehreDuplizierenAus($container, $panel, $starten, cmid, zielkurs, zielabschnitt);
        });

        $panel[0].scrollIntoView({block: 'nearest'});
    }

    /**
     * Lädt die Kurse, in die eingefügt werden darf.
     *
     * @param {jQuery} $kursListe
     * @param {jQuery} $abschnittListe
     * @param {String} begriff Suchbegriff
     */
    function ladeZielkurse($kursListe, $abschnittListe, begriff) {
        $kursListe.empty().append($('<option>', {text: 'Lade Kurse …', disabled: true}));

        Ajax.call([{
            methodname: 'local_kursassistent_get_target_courses',
            args: {courseid: courseid, query: begriff}
        }])[0].done(function(response) {
            $kursListe.empty();
            if (!response.courses.length) {
                $kursListe.append($('<option>', {text: 'Kein passender Kurs gefunden.', disabled: true}));
                $abschnittListe.empty();
                return;
            }
            response.courses.forEach(function(kurs) {
                var beschriftung = kurs.fullname + (kurs.iscurrent ? ' (aktueller Kurs)' : '');
                $kursListe.append($('<option>', {value: kurs.id, text: beschriftung}));
            });
            ladeZielabschnitte($abschnittListe, parseInt($kursListe.val(), 10));
        }).fail(function() {
            $kursListe.empty().append($('<option>', {text: 'Kurse konnten nicht geladen werden.', disabled: true}));
        });
    }

    /**
     * Lädt die Abschnitte des gewählten Zielkurses.
     *
     * @param {jQuery} $abschnittListe
     * @param {Number} zielkursid
     */
    function ladeZielabschnitte($abschnittListe, zielkursid) {
        if (!zielkursid) {
            $abschnittListe.empty();
            return;
        }
        $abschnittListe.empty().append($('<option>', {text: 'Lade Abschnitte …', disabled: true}));

        Ajax.call([{
            methodname: 'local_kursassistent_get_course_sections_list',
            args: {courseid: zielkursid}
        }])[0].done(function(response) {
            $abschnittListe.empty();
            response.sections.forEach(function(abschnitt) {
                $abschnittListe.append($('<option>', {
                    value: abschnitt.sectionnum,
                    text: abschnitt.name
                }));
            });
        }).fail(function() {
            $abschnittListe.empty().append($('<option>', {text: 'Abschnitte nicht verfügbar', disabled: true}));
        });
    }

    /**
     * Führt das Duplizieren aus und meldet das Ergebnis zurück.
     *
     * @param {jQuery} $container
     * @param {jQuery} $panel
     * @param {jQuery} $starten Schaltfläche, die währenddessen gesperrt wird
     * @param {Number} cmid
     * @param {Number} zielkurs 0 für denselben Kurs
     * @param {Number} zielabschnitt -1 für hinter dem Original
     */
    function fuehreDuplizierenAus($container, $panel, $starten, cmid, zielkurs, zielabschnitt) {
        $starten.prop('disabled', true).text('Kopie wird erstellt …');

        Ajax.call([{
            methodname: 'local_kursassistent_duplicate_activity',
            args: {
                courseid: courseid,
                cmid: cmid,
                targetcourseid: zielkurs,
                targetsectionnum: zielabschnitt
            }
        }])[0].done(function(response) {
            $panel.remove();
            if (response.queued) {
                var $status = $('<div>', {'class': 'local-kursassistent-panelmeldung'});
                $container.find('.local-kursassistent-panelmeldung').remove();
                $container.prepend($status);
                ueberwacheAuftrag('kopie', $status, true, function(r) {
                    if (r.status === 'fertig' && r.targetcourseid === courseid) {
                        $status.remove();
                        zeigePanelMeldung($container, 'Die Kopie wurde erstellt.', 'erfolg');
                        ladeUebersichtNeu($container);
                    } else if (r.status === 'fertig') {
                        $status.append($('<a>', {href: r.targetcourseurl, target: '_blank', text: 'Zum Zielkurs'}));
                    }
                });
                return;
            }
            if (response.targetcourseid === courseid) {
                zeigePanelMeldung($container, 'Die Kopie wurde erstellt.', 'erfolg');
                ladeUebersichtNeu($container);
                return;
            }
            $container.find('.local-kursassistent-panelmeldung').remove();
            var $meldung = $('<div>', {
                'class': 'local-kursassistent-panelmeldung local-kursassistent-meldung ' +
                    'local-kursassistent-meldung-erfolg'
            });
            $meldung.append($('<span>', {text: 'Die Kopie wurde im anderen Kurs angelegt. '}));
            $meldung.append($('<a>', {
                href: response.targetcourseurl,
                target: '_blank',
                text: 'Zum Zielkurs'
            }));
            $container.prepend($meldung);
        }).fail(function(fehler) {
            $starten.prop('disabled', false).text('Duplizieren');
            zeigeServerfehler(fehler, 'Die Aktivität konnte nicht dupliziert werden.');
        });
    }

    /**
     * Lädt die Übersicht neu, etwa nach dem Duplizieren im selben Kurs.
     *
     * @param {jQuery} $container
     */
    function ladeUebersichtNeu($container) {
        Ajax.call([{
            methodname: 'local_kursassistent_get_course_activities',
            args: {courseid: courseid, textfelder: true}
        }])[0].done(function(response) {
            var $meldung = $container.find('.local-kursassistent-panelmeldung').detach();
            $container.empty();
            if ($meldung.length) {
                $container.append($meldung);
            }
            rendereUebersichtPanel($container, response);
        }).fail(function() {
            Notification.alert('Fehler', 'Die Übersicht konnte nicht neu geladen werden.', 'OK');
        });
    }

    /**
     * Löscht eine Aktivität und baut die Übersicht neu auf.
     *
     * @param {jQuery} $container Panel mit der Übersichtstabelle
     * @param {Number} cmid Kursmodul-ID
     */
    function loescheAktivitaet($container, cmid) {
        Ajax.call([{
            methodname: 'local_kursassistent_delete_activity',
            args: {courseid: courseid, cmid: cmid}
        }])[0].done(function() {
            ladeUebersichtNeu($container);
            zeigePanelMeldung($container, 'Die Aktivität wurde gelöscht.', 'erfolg');
        }).fail(Notification.exception);
    }

    /**
     * Klappt die Aktivitäten eines Abschnitts in der Übersicht ein oder aus.
     *
     * @param {jQuery} $sectionRow Kopfzeile des Abschnitts
     * @param {Boolean} einklappen True zum Einklappen
     */
    function setzeAbschnittKlappe($sectionRow, einklappen) {
        $sectionRow.nextUntil('.local-kursassistent-section-row').toggleClass('d-none', einklappen);
        if (!einklappen && !$('#local-kursassistent-textfelder-schalter').prop('checked')
                && $('#local-kursassistent-textfelder-schalter').length) {
            $sectionRow.nextUntil('.local-kursassistent-section-row', '.local-kursassistent-textfeldzeile')
                .addClass('d-none');
        }
        var $btn = $sectionRow.find('.local-kursassistent-av-klapp');
        $btn.attr('aria-expanded', einklappen ? 'false' : 'true');
        $btn.find('.fa').toggleClass('fa-chevron-down', !einklappen).toggleClass('fa-chevron-right', einklappen);
    }

    /**
     * Baut die Zeile eines Abschnitts in der Übersicht.
     *
     * @param {Object} abschnitt sectionnum, sectionname und sectionvisible
     * @return {jQuery}
     */
    function baueAbschnittsZeile(abschnitt) {
        var sectionVisible = abschnitt.sectionvisible !== undefined ? abschnitt.sectionvisible : 1;
        var $sectionRow = $('<tr>', {'class': 'local-kursassistent-section-row'});
        var $klappCell = $('<td>', {'class': 'text-center'});
        $klappCell.append($('<button>', {
            type: 'button',
            'class': 'btn btn-sm p-0 local-kursassistent-av-klapp',
            'aria-expanded': 'true',
            title: 'Abschnitt ein- oder ausklappen'
        }).append($('<i>', {'class': 'icon fa fa-chevron-down fa-fw m-0', 'aria-hidden': 'true'})));
        var $sectionTd = $('<td>', {
            'class': 'font-weight-bold local-kursassistent-av-sectionheader',
            text: abschnitt.sectionname
        });
        var $sectionVisCell = $('<td>', {'class': 'text-center'});
        var $sectionToggle = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm p-0 local-kursassistent-vis-toggle',
            'data-id': abschnitt.sectionnum,
            'data-type': 'section',
            'data-visible': sectionVisible,
            title: sectionVisible ? 'Abschnitt ausblenden' : 'Abschnitt einblenden'
        });
        $sectionToggle.append($('<img>', {
            src: M.cfg.wwwroot + '/local/kursassistent/pix/' +
                (sectionVisible ? 'eye.svg' : 'eye-off.svg'),
            alt: sectionVisible ? 'Sichtbar' : 'Verborgen',
            'class': 'local-kursassistent-vis-icon'
        }));
        if (!sectionVisible) {
            $sectionToggle.addClass('local-kursassistent-vis-hidden');
        }
        $sectionVisCell.append($sectionToggle);
        $sectionRow.append($klappCell, $sectionTd, $sectionVisCell,
            $('<td>'), $('<td>'), $('<td>'), $('<td>'), $('<td>'), $('<td>'));
        return $sectionRow;
    }

    /**
     * Baut die Zelle mit dem Schalter, der die Bewertung einer Aktivität verbirgt oder zeigt.
     *
     * @param {Object} act Aktivität aus get_course_activities
     * @return {jQuery}
     */
    function baueBewertungsZelle(act) {
        var $cell = $('<td>', {'class': 'text-center'});
        if (!act.hasgrade) {
            return $cell.append($('<span>', {'class': 'text-muted', text: '–'}));
        }
        var verborgen = act.gradehidden ? 1 : 0;
        var $toggle = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm p-0 local-kursassistent-grade-toggle',
            'data-cmid': act.cmid,
            'data-hidden': verborgen,
            title: verborgen ? 'Bewertung einblenden' : 'Bewertung ausblenden'
        });
        $toggle.append($('<img>', {
            src: M.cfg.wwwroot + '/local/kursassistent/pix/' + (verborgen ? 'eye-off.svg' : 'eye.svg'),
            alt: verborgen ? 'Bewertung verborgen' : 'Bewertung sichtbar',
            'class': 'local-kursassistent-vis-icon'
        }));
        if (verborgen) {
            $toggle.addClass('local-kursassistent-vis-hidden');
        }
        return $cell.append($toggle);
    }

    /**
     * Rendert das Übersichts-Panel mit Sichtbarkeitssteuerung.
     *
     * @param {jQuery} $container
     * @param {Object} response
     */
    function rendereUebersichtPanel($container, response) {
        var neueAktivitaet = verbraucheNeueAktivitaet(response.activities);
        $container.append($('<h5>', {text: 'Übersicht: Abschluss, Voraussetzungen & Sichtbarkeit'}));

        if (!response.completionenabled) {
            $container.append($('<div>', {
                'class': 'alert alert-warning',
                text: 'Die Abschlussverfolgung ist in diesem Kurs nicht aktiviert.'
            }));
        }

        if (response.activities.length === 0) {
            $container.append($('<p>', {'class': 'text-muted', text: 'Keine Aktivitäten im Kurs gefunden.'}));
            return;
        }

        // Sichtbarkeit: Massenaktionen.
        var $sichtbarkeitBar = $('<div>', {'class': 'd-flex gap-2 mb-3 align-items-center', style: 'gap:8px'});
        $sichtbarkeitBar.append($('<span>', {'class': 'small font-weight-bold', text: 'Sichtbarkeit:'}));
        var $alleEinBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary',
            text: 'Alle einblenden'
        });
        var $alleAusBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary',
            text: 'Alle ausblenden'
        });
        var $alleZuBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary ml-3',
            text: 'Alle Abschnitte einklappen'
        });
        var $alleAufBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-secondary',
            text: 'Alle Abschnitte ausklappen'
        });
        var $textfelderSchalter = $('<input>', {
            type: 'checkbox',
            id: 'local-kursassistent-textfelder-schalter',
            'class': 'form-check-input ml-1',
            checked: true
        });
        var $textfelderLabel = $('<label>', {
            'for': 'local-kursassistent-textfelder-schalter',
            'class': 'form-check-label small ml-4 mb-0',
            text: 'Textfelder anzeigen'
        });
        $sichtbarkeitBar.append($alleEinBtn, $alleAusBtn, $alleZuBtn, $alleAufBtn);
        var hatTextfelder = response.activities.some(function(a) {
            return !!a.textfeldart;
        });
        if (hatTextfelder) {
            $sichtbarkeitBar.append($('<span>', {'class': 'form-check d-inline-flex align-items-center ml-3'}).append(
                $textfelderSchalter, $textfelderLabel,
                erstelleHilfeIcon('uebersicht_textfelder_help_title', 'uebersicht_textfelder_help')
            ));
        }
        $container.append($sichtbarkeitBar);

        var $tabelle = $('<table>', {'class': 'table table-sm table-striped local-kursassistent-uebersicht-table'});
        var $thead = $('<thead>').append(
            $('<tr>').append(
                $('<th>', {text: '', style: 'width:28px'}),
                $('<th>', {text: 'Aktivität'}),
                $('<th>', {text: 'Sichtbar', 'class': 'text-center', style: 'width:70px'}),
                $('<th>', {text: 'Kopie', 'class': 'text-center', style: 'width:60px'}),
                $('<th>', {text: 'Löschen', 'class': 'text-center', style: 'width:70px'}),
                $('<th>', {'class': 'text-center', style: 'width:90px'}).append(
                    $('<span>', {text: 'Bewertung'}),
                    erstelleHilfeIcon('uebersicht_bewertung_help_title', 'uebersicht_bewertung_help')
                ),
                $('<th>', {text: 'Abschluss'}),
                $('<th>', {text: 'Voraussetzungen'}),
                $('<th>', {text: 'Kompetenzen'})
            )
        );
        $tabelle.append($thead);

        var $tbody = $('<tbody>');
        var lastSection = -1;
        var completionLabels = {'0': 'Keine', '1': 'Manuell', '2': 'Automatisch'};

        // Abschnitte für Sichtbarkeits-Toggle sammeln.
        var sectionsSeen = {};

        // Abschnitte ohne anzeigbare Aktivität erscheinen trotzdem, damit sie sich ein- und ausblenden lassen.
        var ausgegeben = {};
        var haengeLeereAbschnitteAn = function(bisNummer) {
            (response.sections || []).forEach(function(abschnitt) {
                if (abschnitt.sectionnum < bisNummer && !ausgegeben[abschnitt.sectionnum]) {
                    ausgegeben[abschnitt.sectionnum] = true;
                    $tbody.append(baueAbschnittsZeile(abschnitt));
                    $tbody.append($('<tr>', {'class': 'local-kursassistent-av-leer'}).append($('<td>'), $('<td>', {
                        colspan: 8,
                        'class': 'text-muted small',
                        text: 'Keine Aktivitäten in diesem Abschnitt.'
                    })));
                }
            });
        };

        response.activities.forEach(function(act) {
            if (act.sectionnum !== lastSection) {
                sectionsSeen[act.sectionnum] = true;
                haengeLeereAbschnitteAn(act.sectionnum);
                $tbody.append(baueAbschnittsZeile({
                    sectionnum: act.sectionnum,
                    sectionname: act.sectionname,
                    sectionvisible: act.sectionvisible
                }));
                ausgegeben[act.sectionnum] = true;
                lastSection = act.sectionnum;
            }

            var completionText = baueAbschlussText(act, completionLabels);
            var restrictionTexts = baueBedingungsTexte(act.restrictions);

            var actVisible = act.visible !== undefined ? act.visible : 1;
            var $row = $('<tr>', {
                'class': 'local-kursassistent-sortrow',
                'data-cmid': act.cmid,
                'data-sectionnum': act.sectionnum
            });

            // Anfasser zum Umsortieren.
            var $griffCell = $('<td>', {'class': 'local-kursassistent-griffzelle'});
            $griffCell.append($('<span>', {
                'class': 'local-kursassistent-griff',
                title: 'Zum Verschieben ziehen',
                'aria-hidden': 'true'
            }).append($('<i>', {'class': 'icon fa fa-arrows fa-fw m-0'})));
            $row.append($griffCell);

            var $nameCell = $('<td>');
            if (act.textfeldart) {
                var artText = {video: 'Video', lerninformation: 'Lerninformation'};
                $row.addClass('local-kursassistent-textfeldzeile');
                $nameCell.append($('<i>', {'class': 'icon fa fa-align-left fa-fw text-muted', 'aria-hidden': 'true'}));
                $nameCell.append($('<span>', {'class': 'text-muted', text: ' ' + act.name + ' '}));
                $nameCell.append($('<span>', {
                    'class': 'badge badge-light border text-muted',
                    text: artText[act.textfeldart] || 'Textfeld'
                }));
            } else {
                $nameCell.text(act.name);
            }
            if (!actVisible) {
                $nameCell.addClass('text-muted');
            }
            $row.append($nameCell);

            // Sichtbarkeits-Toggle.
            var $visCell = $('<td>', {'class': 'text-center'});
            var $visToggle = $('<button>', {
                type: 'button',
                'class': 'btn btn-sm p-0 local-kursassistent-vis-toggle',
                'data-id': act.cmid,
                'data-type': 'activity',
                'data-visible': actVisible,
                title: actVisible ? 'Aktivität ausblenden' : 'Aktivität einblenden'
            });
            $visToggle.append($('<img>', {
                src: M.cfg.wwwroot + '/local/kursassistent/pix/' +
                    (actVisible ? 'eye.svg' : 'eye-off.svg'),
                alt: actVisible ? 'Sichtbar' : 'Verborgen',
                'class': 'local-kursassistent-vis-icon'
            }));
            if (!actVisible) {
                $visToggle.addClass('local-kursassistent-vis-hidden');
            }
            $visCell.append($visToggle);
            $row.append($visCell);

            // Duplizieren.
            var $duplCell = $('<td>', {'class': 'text-center'});
            var $duplBtn = $('<button>', {
                type: 'button',
                'class': 'btn btn-sm p-0 local-kursassistent-dupl-btn',
                'data-cmid': act.cmid,
                'data-name': act.name,
                title: 'Aktivität duplizieren'
            });
            $duplBtn.append($('<img>', {
                src: M.cfg.wwwroot + '/local/kursassistent/pix/copy.svg',
                alt: 'Duplizieren',
                'class': 'local-kursassistent-vis-icon'
            }));
            $duplCell.append($duplBtn);
            $row.append($duplCell);

            // Löschen.
            var $loeschCell = $('<td>', {'class': 'text-center'});
            $loeschCell.append($('<button>', {
                type: 'button',
                'class': 'btn btn-sm p-0 local-kursassistent-loesch-btn',
                'data-cmid': act.cmid,
                'data-name': act.name,
                title: 'Aktivität löschen',
                'aria-label': 'Aktivität löschen: ' + act.name
            }).append($('<i>', {'class': 'icon fa fa-trash-o fa-fw m-0 text-danger', 'aria-hidden': 'true'})));
            $row.append($loeschCell);

            // Bewertung im Bewertungsbuch verbergen oder zeigen.
            $row.append(baueBewertungsZelle(act));

            var $completionCell = $('<td>');
            var badgeClasses = {'0': 'badge-secondary', '1': 'badge-primary', '2': 'badge-success'};
            var badgeClass = badgeClasses[String(act.completion)] || 'badge-success';
            if (act.textfeldart) {
                $completionCell.append($('<span>', {'class': 'text-muted', text: '–'}));
            } else {
                $completionCell.append($('<span>', {
                    'class': 'badge ' + badgeClass,
                    text: completionText
                }));
            }
            $row.append($completionCell);
            $row.append($('<td>', {text: restrictionTexts.length > 0 ? restrictionTexts.join('; ') : '–'}));

            // Spalte für die Kompetenzen. Befüllt wird sie nachgelagert, sobald der
            // Kompetenzbaum geladen ist.
            $row.append($('<td>', {
                'class': 'local-kursassistent-kompspalte',
                'data-cmid': act.cmid,
                'data-modname': act.modname
            }));
            $tbody.append($row);
        });
        // Leere Abschnitte nach der letzten Aktivität.
        haengeLeereAbschnitteAn(Infinity);

        $tabelle.append($tbody);
        $container.append($tabelle);

        // Textfelder ein- oder ausblenden (nur in dieser Ansicht).
        $textfelderSchalter.on('change', function() {
            $tbody.find('.local-kursassistent-textfeldzeile').toggleClass('d-none', !this.checked);
        });

        // Sichtbarkeits-Toggle-Handler.
        $container.on('click', '.local-kursassistent-vis-toggle', function() {
            var $btn = $(this);
            var id = parseInt($btn.data('id'), 10);
            var type = $btn.data('type');
            var currentVisible = parseInt($btn.data('visible'), 10);
            var newVisible = currentVisible ? 0 : 1;

            $btn.css('opacity', 0.4);

            Ajax.call([{
                methodname: 'local_kursassistent_set_visibility',
                args: {
                    courseid: courseid,
                    updates: [{id: id, type: type, visible: newVisible}]
                }
            }])[0].done(function() {
                etwasEingefuegt = true;
                $btn.data('visible', newVisible).attr('data-visible', newVisible);
                $btn.find('img').attr('src', M.cfg.wwwroot + '/local/kursassistent/pix/' +
                    (newVisible ? 'eye.svg' : 'eye-off.svg'))
                    .attr('alt', newVisible ? 'Sichtbar' : 'Verborgen');
                var objekt = type === 'section' ? 'Abschnitt' : 'Aktivität';
                var aktion = newVisible ? ' ausblenden' : ' einblenden';
                $btn.attr('title', objekt + aktion);
                $btn.toggleClass('local-kursassistent-vis-hidden', !newVisible);
                $btn.css('opacity', 1);

                // Name-Zelle updaten (text-muted bei unsichtbar).
                if (type === 'activity') {
                    $btn.closest('tr').find('td:first').toggleClass('text-muted', !newVisible);
                }
            }).fail(function() {
                $btn.css('opacity', 1);
                Notification.alert('Fehler', 'Die Sichtbarkeit konnte nicht geändert werden.', 'OK');
            });
        });

        // Bewertung verbergen oder zeigen: setzt das Merkmal des Bewertungselements.
        $container.on('click', '.local-kursassistent-grade-toggle', function() {
            var $btn = $(this);
            var neu = parseInt($btn.attr('data-hidden'), 10) ? 0 : 1;
            $btn.css('opacity', 0.4);
            Ajax.call([{
                methodname: 'local_kursassistent_set_grade_visibility',
                args: {courseid: courseid, cmid: parseInt($btn.attr('data-cmid'), 10), hidden: neu}
            }])[0].done(function(antwort) {
                var verborgen = antwort.hidden ? 1 : 0;
                $btn.attr('data-hidden', verborgen)
                    .attr('title', verborgen ? 'Bewertung einblenden' : 'Bewertung ausblenden')
                    .toggleClass('local-kursassistent-vis-hidden', !!verborgen)
                    .css('opacity', 1);
                $btn.find('img')
                    .attr('src', M.cfg.wwwroot + '/local/kursassistent/pix/' + (verborgen ? 'eye-off.svg' : 'eye.svg'))
                    .attr('alt', verborgen ? 'Bewertung verborgen' : 'Bewertung sichtbar');
            }).fail(function() {
                $btn.css('opacity', 1);
                Notification.alert('Fehler', 'Die Sichtbarkeit der Bewertung konnte nicht geändert werden.', 'OK');
            });
        });

        // Massenaktionen: Alle ein-/ausblenden.
        $alleEinBtn.on('click', function() {
            massenSichtbarkeit($container, 1);
        });
        $alleAusBtn.on('click', function() {
            massenSichtbarkeit($container, 0);
        });

        // Abschnitte ein- und ausklappen.
        $tabelle.on('click', '.local-kursassistent-av-klapp', function() {
            setzeAbschnittKlappe($(this).closest('tr'), $(this).attr('aria-expanded') === 'true');
        });
        $alleZuBtn.on('click', function() {
            $tabelle.find('.local-kursassistent-section-row').each(function() {
                setzeAbschnittKlappe($(this), true);
            });
        });
        $alleAufBtn.on('click', function() {
            $tabelle.find('.local-kursassistent-section-row').each(function() {
                setzeAbschnittKlappe($(this), false);
            });
        });

        // Umsortieren per Ziehen aktivieren.
        aktiviereSortierung($container);

        // Kompetenzen nachladen und Spalte befüllen.
        ladeKompetenzen($container);

        if (neueAktivitaet) {
            markiereNeueAktivitaet($container, neueAktivitaet);
        }

        $container.off('click.kakompetenz').on('click.kakompetenz',
            '.local-kursassistent-komp-btn', function() {
                oeffneKompetenzDialog($container, parseInt($(this).data('cmid'), 10));
            });

        // Löschen-Schaltflächen.
        $container.off('click.kaloeschen').on('click.kaloeschen', '.local-kursassistent-loesch-btn', function() {
            var cmid = parseInt($(this).data('cmid'), 10);
            var name = String($(this).data('name'));
            Notification.confirm(
                'Aktivität löschen',
                'Soll „' + name + '“ wirklich gelöscht werden? Abgaben und Bewertungen dieser Aktivität gehen verloren. ' +
                    'Ist der Papierkorb des Kurses aktiv, lässt sich die Aktivität dort wiederherstellen.',
                'Löschen',
                'Abbrechen',
                function() {
                    loescheAktivitaet($container, cmid);
                }
            );
        });

        // Duplizieren-Schaltflächen.
        $container.off('click.kaduplizieren').on('click.kaduplizieren',
            '.local-kursassistent-dupl-btn', function() {
                var $btn = $(this);
                oeffneDuplizierenDialog($container, parseInt($btn.data('cmid'), 10),
                    String($btn.data('name')));
            });
    }

    /**
     * Setzt die Sichtbarkeit aller Aktivitäten und Abschnitte auf einmal.
     *
     * @param {jQuery} $container
     * @param {Number} visible 1=einblenden, 0=ausblenden
     */
    function massenSichtbarkeit($container, visible) {
        var updates = [];
        // Ausgeblendete Textfeld-Zeilen bleiben unverändert.
        var $schalter = $container.find('.local-kursassistent-vis-toggle').filter(function() {
            return $(this).closest('tr.local-kursassistent-textfeldzeile.d-none').length === 0;
        });
        $schalter.each(function() {
            var $btn = $(this);
            var current = parseInt($btn.data('visible'), 10);
            if (current !== visible) {
                updates.push({
                    id: parseInt($btn.data('id'), 10),
                    type: $btn.data('type'),
                    visible: visible
                });
            }
        });

        if (updates.length === 0) {
            return;
        }

        $schalter.css('opacity', 0.4);

        Ajax.call([{
            methodname: 'local_kursassistent_set_visibility',
            args: {courseid: courseid, updates: updates}
        }])[0].done(function() {
            etwasEingefuegt = true;
            $schalter.each(function() {
                var $btn = $(this);
                $btn.data('visible', visible).attr('data-visible', visible);
                $btn.find('img').attr('src', M.cfg.wwwroot + '/local/kursassistent/pix/' +
                    (visible ? 'eye.svg' : 'eye-off.svg'))
                    .attr('alt', visible ? 'Sichtbar' : 'Verborgen');
                $btn.toggleClass('local-kursassistent-vis-hidden', !visible);
                $btn.css('opacity', 1);
                if ($btn.data('type') === 'activity') {
                    $btn.closest('tr').find('td:first').toggleClass('text-muted', !visible);
                }
            });
        }).fail(function() {
            $schalter.css('opacity', 1);
            Notification.alert('Fehler', 'Die Sichtbarkeit konnte nicht geändert werden.', 'OK');
        });
    }

    // ---------------------------------------------------------------
    // Abschnittsvorlagen-Panel
    // ---------------------------------------------------------------

    /**
     * Rendert das Panel für Abschnittsvorlagen.
     *
     * @param {jQuery} $container
     * @param {jQuery} $overlay
     */
    function rendereAbschnittsvorlagenPanel($container, $overlay) {
        $container.append($('<h5>', {text: 'Abschnittsvorlagen'}));
        $container.append($('<p>', {
            'class': 'small text-muted mb-3',
            text: 'Wende vorgefertigte Vorlagen auf Kursabschnitte an oder erstelle ' +
                'eigene Vorlagen aus deiner aktuellen Baustein-Auswahl.'
        }));

        // Zielabschnitt-Auswahl (Optionen aus dem Hauptdropdown übernehmen).
        var $sectionWrap = $('<div>', {'class': 'mb-3'});
        $sectionWrap.append($('<label>', {'class': 'small text-muted d-block mb-1', text: 'Zielabschnitt für Vorlage'}));
        var $sectionSelect = $('<select>', {'class': 'form-control local-kursassistent-sectpl-section'});
        $overlay.find('.local-kursassistent-section option').each(function() {
            $sectionSelect.append($('<option>', {value: $(this).val(), text: $(this).text()}));
        });
        // Vorauswahl auf aktuell gewählten Abschnitt setzen.
        var aktuell = $overlay.find('.local-kursassistent-section').val();
        if (aktuell) {
            $sectionSelect.val(aktuell);
        }
        $sectionWrap.append($sectionSelect);
        $container.append($sectionWrap);

        var $loader = $('<div>', {'class': 'text-center py-3'});
        $loader.append($('<span>', {'class': 'text-muted', text: 'Lade Vorlagen …'}));
        $container.append($loader);

        Ajax.call([{
            methodname: 'local_kursassistent_get_section_templates',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            $loader.remove();
            rendereVorlagenListe($container, response, $overlay);
        }).fail(function() {
            $loader.remove();
            $container.append($('<div>', {
                'class': 'alert alert-danger',
                text: 'Vorlagen konnten nicht geladen werden.'
            }));
        });
    }

    /**
     * Rendert die Vorlagenliste und die Steuerungselemente.
     *
     * @param {jQuery} $container
     * @param {Object} response Server-Antwort mit templates
     * @param {jQuery} $overlay
     */
    function rendereVorlagenListe($container, response, $overlay) {
        // Bestehende Liste und Buttons entfernen (bei Neuaufbau).
        $container.find('.local-kursassistent-sectpl-content').remove();

        var $content = $('<div>', {'class': 'local-kursassistent-sectpl-content'});

        if (response.templates.length === 0) {
            $content.append($('<p>', {
                'class': 'text-muted mb-3',
                text: 'Es sind noch keine Vorlagen vorhanden.'
            }));
        } else {
            var $liste = $('<div>', {'class': 'local-kursassistent-av-liste mb-3'});

            response.templates.forEach(function(tpl) {
                var $row = $('<div>', {
                    'class': 'local-kursassistent-av-row local-kursassistent-sectpl-row',
                    'data-tplid': tpl.id
                });

                var typLabel = tpl.isown ? 'Persönlich' : 'Global';
                var $badge = $('<span>', {
                    'class': 'badge ' + (tpl.isown ? 'badge-info' : 'badge-secondary'),
                    text: typLabel
                });

                var $nameWrap = $('<div>', {'class': 'local-kursassistent-sectpl-name'});
                $nameWrap.append($('<span>', {'class': 'font-weight-bold', text: tpl.name}));
                $nameWrap.append(' ');
                $nameWrap.append($badge);
                if (tpl.description) {
                    $nameWrap.append($('<div>', {'class': 'small text-muted', text: tpl.description}));
                }

                var $actions = $('<div>', {'class': 'local-kursassistent-sectpl-actions'});

                // Anwenden-Button.
                var $applyBtn = $('<button>', {
                    type: 'button',
                    'class': 'btn btn-sm btn-primary',
                    text: 'Anwenden'
                });
                $applyBtn.on('click', function() {
                    wendeVorlageAn(tpl, $container);
                });
                $actions.append($applyBtn);

                // Löschen-Button (nur wenn candelete).
                if (tpl.candelete) {
                    var $delBtn = $('<button>', {
                        type: 'button',
                        'class': 'btn btn-sm btn-outline-danger ml-1',
                        title: 'Vorlage löschen'
                    }).html('&times;');
                    $delBtn.on('click', function() {
                        loescheVorlage(tpl, $container, response, $overlay);
                    });
                    $actions.append($delBtn);
                }

                $row.append($nameWrap, $actions);
                $liste.append($row);
            });

            $content.append($liste);
        }

        // ========== Abschnitt als Vorlage speichern ==========
        var $snapshotBereich = $('<div>', {'class': 'local-kursassistent-sectpl-neu mb-3'});
        $snapshotBereich.append($('<h6>', {text: 'Abschnitt als Vorlage speichern'}));
        $snapshotBereich.append($('<p>', {
            'class': 'small text-muted mb-2',
            text: 'Übernimmt alle Elemente (Bausteine und Aktivitäten) des gewählten Abschnitts als Vorlage.'
        }));

        var $snapSectionWrap = $('<div>', {'class': 'd-flex mb-2', style: 'gap:8px'});
        var $snapSectionSelect = $('<select>', {'class': 'form-control form-control-sm'});
        $overlay.find('.local-kursassistent-section option').each(function() {
            $snapSectionSelect.append($('<option>', {value: $(this).val(), text: $(this).text()}));
        });
        var aktuellSnap = $overlay.find('.local-kursassistent-section').val();
        if (aktuellSnap) {
            $snapSectionSelect.val(aktuellSnap);
        }
        var $snapLoadBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-primary',
            text: 'Laden'
        });
        $snapSectionWrap.append($snapSectionSelect, $snapLoadBtn);
        $snapshotBereich.append($snapSectionWrap);

        var $snapPreview = $('<div>', {'class': 'local-kursassistent-sectpl-baustein-liste mb-2 d-none'});
        $snapshotBereich.append($snapPreview);

        var $snapNameInput = $('<input>', {
            type: 'text',
            'class': 'form-control form-control-sm mb-2 d-none',
            placeholder: 'Name der Vorlage'
        });
        var $snapGlobalCheck = $('<label>', {'class': 'small d-flex align-items-center mb-2 d-none', style: 'gap:6px'});
        var $snapGlobalCb = $('<input>', {type: 'checkbox'});
        $snapGlobalCheck.append($snapGlobalCb, 'Globale Vorlage (für alle Lehrkräfte)');

        var $snapSaveBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary d-none',
            text: 'Als Vorlage speichern'
        });

        $snapshotBereich.append($snapNameInput, $snapGlobalCheck, $snapSaveBtn);

        // Laden: Abschnittsinhalte anzeigen.
        $snapLoadBtn.on('click', function() {
            var secnum = parseInt($snapSectionSelect.val(), 10) || 0;
            $snapLoadBtn.prop('disabled', true).text('Lädt …');
            Ajax.call([{
                methodname: 'local_kursassistent_get_section_content',
                args: {courseid: courseid, sectionnum: secnum}
            }])[0].done(function(secRes) {
                $snapLoadBtn.prop('disabled', false).text('Laden');
                $snapPreview.empty().removeClass('d-none');
                $snapNameInput.removeClass('d-none');
                $snapGlobalCheck.removeClass('d-none');
                $snapSaveBtn.removeClass('d-none');

                if (secRes.items.length === 0) {
                    $snapPreview.append($('<p>', {
                        'class': 'small text-muted p-2',
                        text: 'Der Abschnitt enthält keine Elemente.'
                    }));
                    $snapSaveBtn.addClass('d-none');
                    return;
                }

                $snapNameInput.val(secRes.sectionname + ' (Vorlage)');

                secRes.items.forEach(function(item, idx) {
                    var $row = $('<label>', {'class': 'local-kursassistent-av-row local-kursassistent-lp-row'});
                    var $cb = $('<input>', {
                        type: 'checkbox',
                        'class': 'local-kursassistent-snap-check mr-2',
                        checked: true,
                        'data-idx': idx
                    });
                    var artLabel = item.art === 'aktivitaet' ? '⚙ ' + item.modname : '📝';
                    $row.append($cb, $('<span>', {text: artLabel + ' ' + item.name}));
                    $snapPreview.append($row);
                });

                // Speichern-Handler.
                $snapSaveBtn.off('click').on('click', function() {
                    var snapName = $snapNameInput.val().trim();
                    if (!snapName) {
                        Notification.alert('Hinweis', 'Bitte gib einen Namen für die Vorlage ein.', 'OK');
                        return;
                    }
                    var definition = [];
                    $snapPreview.find('.local-kursassistent-snap-check:checked').each(function() {
                        var idx = parseInt($(this).data('idx'), 10);
                        var item = secRes.items[idx];
                        if (item.art === 'aktivitaet') {
                            definition.push({
                                art: 'aktivitaet',
                                modname: item.modname,
                                name: item.name,
                                intro: item.intro || ''
                            });
                        } else {
                            definition.push({
                                art: 'baustein',
                                typeid: item.typeid,
                                inhalt: item.intro || ''
                            });
                        }
                    });
                    if (definition.length === 0) {
                        Notification.alert('Hinweis', 'Bitte wähle mindestens ein Element aus.', 'OK');
                        return;
                    }
                    $snapSaveBtn.prop('disabled', true).text('Speichert …');
                    Ajax.call([{
                        methodname: 'local_kursassistent_save_section_template',
                        args: {
                            courseid: courseid,
                            id: 0,
                            name: snapName,
                            description: 'Erstellt aus Abschnitt „' + secRes.sectionname + '"',
                            definition: JSON.stringify(definition),
                            isglobal: $snapGlobalCb.is(':checked')
                        }
                    }])[0].done(function() {
                        $snapSaveBtn.prop('disabled', false).text('Als Vorlage speichern');
                        ladeVorlagenListeNeu($container, $overlay);
                    }).fail(function() {
                        $snapSaveBtn.prop('disabled', false).text('Als Vorlage speichern');
                        Notification.alert('Fehler', 'Konnte nicht gespeichert werden.', 'OK');
                    });
                });
            }).fail(function() {
                $snapLoadBtn.prop('disabled', false).text('Laden');
                Notification.alert('Fehler', 'Abschnittsinhalt konnte nicht geladen werden.', 'OK');
            });
        });

        $content.append($snapshotBereich);

        // ========== Neue Vorlage manuell erstellen ==========
        var $neuerBereich = $('<div>', {'class': 'local-kursassistent-sectpl-neu'});
        $neuerBereich.append($('<h6>', {text: 'Neue Vorlage manuell erstellen'}));

        var $nameInput = $('<input>', {
            type: 'text',
            'class': 'form-control form-control-sm mb-2',
            placeholder: 'Name der Vorlage'
        });
        var $descInput = $('<input>', {
            type: 'text',
            'class': 'form-control form-control-sm mb-2',
            placeholder: 'Beschreibung (optional)'
        });

        // === Tab-Leiste: Bausteine | Aktivitäten ===
        var $tabBar = $('<div>', {'class': 'local-kursassistent-tabbar mb-2'});
        var $tabBausteine = $('<button>', {
            type: 'button',
            'class': 'local-kursassistent-tabbtn active',
            text: 'Bausteine'
        });
        var $tabAktivitaeten = $('<button>', {
            type: 'button',
            'class': 'local-kursassistent-tabbtn',
            text: 'Aktivitäten'
        });
        $tabBar.append($tabBausteine, $tabAktivitaeten);

        // === Baustein-Tab ===
        var $bausteinPane = $('<div>', {'class': 'local-kursassistent-sectpl-baustein-liste mb-2'});

        Ajax.call([{
            methodname: 'local_kursassistent_get_bausteine',
            args: {courseid: courseid}
        }])[0].done(function(bausteinResponse) {
            var textBausteine = bausteinResponse.bausteine.filter(function(b) {
                return b.typ === 'text';
            });
            textBausteine.forEach(function(b) {
                var $row = $('<label>', {'class': 'local-kursassistent-av-row local-kursassistent-lp-row'});
                var $cb = $('<input>', {
                    type: 'checkbox',
                    'class': 'local-kursassistent-sectpl-check mr-2',
                    value: b.id
                });
                $row.append($cb, $('<span>', {text: b.titel}));
                $bausteinPane.append($row);

                var $textWrap = $('<div>', {
                    'class': 'local-kursassistent-textinput d-none',
                    'data-for-baustein': b.id
                });
                var $textarea = $('<textarea>', {
                    'class': 'form-control form-control-sm local-kursassistent-sectpl-inhalt',
                    rows: 3,
                    placeholder: b.titel + ' — Inhalt eingeben …',
                    'data-typeid': b.id
                });
                $textWrap.append($textarea);
                $bausteinPane.append($textWrap);

                $cb.on('change', function() {
                    if ($(this).is(':checked')) {
                        $textWrap.removeClass('d-none');
                    } else {
                        $textWrap.addClass('d-none');
                        $textarea.val('');
                    }
                });
            });
            if (textBausteine.length === 0) {
                $bausteinPane.append($('<p>', {
                    'class': 'small text-muted p-2',
                    text: 'Keine Text-Bausteine verfügbar.'
                }));
            }
        });

        // === Aktivitäten-Tab ===
        var $aktivitaetenPane = $('<div>', {'class': 'local-kursassistent-sectpl-baustein-liste mb-2 d-none'});
        var $aktListe = $('<div>', {'class': 'local-kursassistent-sectpl-akt-eintraege'});
        $aktivitaetenPane.append($aktListe);

        // Aktivitätstyp-Auswahl + Hinzufügen-Button.
        var $aktAddRow = $('<div>', {'class': 'd-flex mt-2 p-2', style: 'gap:6px'});
        var $aktTypeSelect = $('<select>', {'class': 'form-control form-control-sm'});
        var $aktNameInput = $('<input>', {
            type: 'text',
            'class': 'form-control form-control-sm',
            placeholder: 'Name der Aktivität'
        });
        var $aktAddBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-outline-primary',
            text: '+ Hinzufügen'
        });
        $aktAddRow.append($aktTypeSelect, $aktNameInput, $aktAddBtn);
        $aktivitaetenPane.append($aktAddRow);

        // Aktivitätstypen laden.
        Ajax.call([{
            methodname: 'local_kursassistent_get_activity_types',
            args: {courseid: courseid}
        }])[0].done(function(typesRes) {
            typesRes.types.forEach(function(t) {
                $aktTypeSelect.append($('<option>', {value: t.modname, text: t.displayname}));
            });
        });

        var aktCounter = 0;
        $aktAddBtn.on('click', function() {
            var modname = $aktTypeSelect.val();
            var aktName = $aktNameInput.val().trim();
            if (!aktName) {
                aktName = $aktTypeSelect.find('option:selected').text();
            }
            var id = 'akt_' + (++aktCounter);
            var $row = $('<div>', {
                'class': 'local-kursassistent-av-row',
                'data-aktid': id,
                'data-modname': modname,
                'data-aktname': aktName
            });
            $row.append($('<span>', {'class': 'badge badge-primary mr-2', text: modname}));
            $row.append($('<span>', {'class': 'flex-grow-1', text: aktName}));
            var $removeBtn = $('<button>', {
                type: 'button',
                'class': 'btn btn-sm btn-outline-danger',
                title: 'Entfernen'
            }).html('&times;');
            $removeBtn.on('click', function() {
                $row.remove();
            });
            $row.append($removeBtn);
            $aktListe.append($row);
            $aktNameInput.val('');
        });

        // Tab-Umschaltung.
        $tabBausteine.on('click', function() {
            $tabBausteine.addClass('active');
            $tabAktivitaeten.removeClass('active');
            $bausteinPane.removeClass('d-none');
            $aktivitaetenPane.addClass('d-none');
        });
        $tabAktivitaeten.on('click', function() {
            $tabAktivitaeten.addClass('active');
            $tabBausteine.removeClass('active');
            $aktivitaetenPane.removeClass('d-none');
            $bausteinPane.addClass('d-none');
        });

        // Global-Checkbox.
        var $globalCheck = $('<label>', {'class': 'small d-flex align-items-center mb-2', style: 'gap:6px'});
        var $globalCb = $('<input>', {type: 'checkbox', 'class': 'local-kursassistent-sectpl-global'});
        $globalCheck.append($globalCb, 'Globale Vorlage (für alle Lehrkräfte)');

        var $saveBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary',
            text: 'Vorlage speichern'
        });
        $saveBtn.on('click', function() {
            speichereVorlage($nameInput, $descInput, $globalCb, $bausteinPane, $aktListe, $container, $overlay, $saveBtn);
        });

        $neuerBereich.append($nameInput, $descInput, $tabBar, $bausteinPane, $aktivitaetenPane, $globalCheck, $saveBtn);
        $content.append($neuerBereich);
        $container.append($content);
    }

    /**
     * Baut den Anzeigetext für die Abschlussverfolgung einer Aktivität.
     *
     * Ausgelagert, damit die Rendering-Schleife übersichtlich bleibt.
     *
     * @param {Object} act Aktivitätsdaten
     * @param {Object} labels Zuordnung Abschlussart zu Anzeigetext
     * @return {String}
     */
    function baueAbschlussText(act, labels) {
        var text = labels[act.completion] || 'Keine';
        if (act.completion !== 2) {
            return text;
        }

        var bedingungen = [
            {feld: act.completionview, name: 'Ansicht'},
            {feld: act.completionsubmit, name: 'Abgabe'},
            {feld: act.completiongrade, name: 'Bewertung'},
            {feld: act.completionpassgrade, name: 'Bestehen'}
        ];
        var details = bedingungen.filter(function(b) {
            return b.feld;
        }).map(function(b) {
            return b.name;
        });

        if (details.length > 0) {
            text += ' (' + details.join(', ') + ')';
        }
        return text;
    }

    /**
     * Baut die Anzeigetexte für die Voraussetzungen einer Aktivität.
     *
     * @param {Array} restrictions Liste der Bedingungen
     * @return {Array} Lesbare Texte
     */
    function baueBedingungsTexte(restrictions) {
        var praefixe = {
            completion: 'Abschluss von: ',
            date: 'Datum: ',
            grade: 'Bewertung: '
        };

        return restrictions.map(function(r) {
            if (r.type === 'completion') {
                return praefixe.completion + r.cmname;
            }
            if (praefixe[r.type]) {
                return praefixe[r.type] + r.description;
            }
            return r.type;
        });
    }

    /**
     * Lädt die Vorlagenliste neu und zeigt eine Erfolgsmeldung an.
     *
     * Bewusst als eigene Funktion, damit die Aufrufkette flach bleibt.
     *
     * @param {jQuery} $container
     * @param {jQuery} $overlay
     */
    function ladeVorlagenListeNeu($container, $overlay) {
        Ajax.call([{
            methodname: 'local_kursassistent_get_section_templates',
            args: {courseid: courseid}
        }])[0].done(function(newResponse) {
            rendereVorlagenListe($container, newResponse, $overlay);
            $container.find('.local-kursassistent-meldung').remove();
            $container.append($('<div>', {
                'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                text: 'Abschnittsvorlage wurde gespeichert.'
            }));
        });
    }

    /**
     * Wendet eine Vorlage auf den aktuell gewählten Abschnitt an.
     *
     * @param {Object} tpl Vorlagen-Daten
     * @param {jQuery} $container
     */
    function wendeVorlageAn(tpl, $container) {
        // Abschnitts-Auswahl aus dem Subpanel verwenden (nicht aus dem versteckten Hauptdropdown).
        var $sectSelect = $container.find('.local-kursassistent-sectpl-section');
        var sectionnum = parseInt($sectSelect.val(), 10) || 0;
        var sectionName = $sectSelect.find('option:selected').text();

        // Bestätigungsdialog inline.
        var bestehend = $container.find('.local-kursassistent-sectpl-confirm');
        if (bestehend.length) {
            bestehend.remove();
        }

        var $confirm = $('<div>', {'class': 'local-kursassistent-sectpl-confirm local-kursassistent-renamepanel mt-2'});
        $confirm.append($('<p>', {
            'class': 'small mb-2',
            text: 'Die Vorlage „' + tpl.name + '" wird auf den Abschnitt „' + sectionName +
                '" angewendet. Vorhandene Inhalte bleiben erhalten.'
        }));
        var $confirmFooter = $('<div>', {'class': 'd-flex justify-content-end', style: 'gap:8px'});
        var $cancelBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-secondary',
            text: 'Abbrechen'
        });
        $cancelBtn.on('click', function() {
            $confirm.remove();
        });
        var $okBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-primary',
            text: 'Anwenden'
        });
        $okBtn.on('click', function() {
            $okBtn.prop('disabled', true).text('Wird angewendet …');

            Ajax.call([{
                methodname: 'local_kursassistent_apply_section_template',
                args: {courseid: courseid, sectionnum: sectionnum, templateid: tpl.id}
            }])[0].done(function(res) {
                $confirm.remove();
                etwasEingefuegt = true;
                $container.find('.local-kursassistent-meldung').remove();
                $container.append($('<div>', {
                    'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                    text: 'Vorlage angewendet: ' + res.erzeugt + ' Baustein(e) eingefügt.'
                }));
                if (res.message) {
                    $container.append($('<div>', {
                        'class': 'alert alert-warning mt-2 local-kursassistent-meldung',
                        text: res.message
                    }));
                }
            }).fail(function() {
                $okBtn.prop('disabled', false).text('Anwenden');
                Notification.alert('Fehler', 'Die Vorlage konnte nicht angewendet werden.', 'OK');
            });
        });
        $confirmFooter.append($cancelBtn, $okBtn);
        $confirm.append($confirmFooter);
        $container.append($confirm);
        $confirm[0].scrollIntoView({block: 'nearest'});
    }

    /**
     * Löscht eine Vorlage nach Bestätigung.
     *
     * @param {Object} tpl
     * @param {jQuery} $container
     * @param {Object} response
     * @param {jQuery} $overlay
     */
    function loescheVorlage(tpl, $container, response, $overlay) {
        // Inline-Bestätigung.
        var $row = $container.find('[data-tplid="' + tpl.id + '"]');
        if ($row.find('.local-kursassistent-sectpl-delconfirm').length) {
            return;
        }
        var $delConfirm = $('<div>', {'class': 'local-kursassistent-sectpl-delconfirm small mt-1'});
        $delConfirm.append($('<span>', {text: 'Wirklich löschen? '}));
        var $jaBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-danger mr-1',
            text: 'Ja'
        });
        var $neinBtn = $('<button>', {
            type: 'button',
            'class': 'btn btn-sm btn-secondary',
            text: 'Nein'
        });
        $neinBtn.on('click', function() {
            $delConfirm.remove();
        });
        $jaBtn.on('click', function() {
            $jaBtn.prop('disabled', true).text('Löscht …');
            Ajax.call([{
                methodname: 'local_kursassistent_delete_section_template',
                args: {courseid: courseid, id: tpl.id}
            }])[0].done(function() {
                // Vorlagenliste neu laden.
                Ajax.call([{
                    methodname: 'local_kursassistent_get_section_templates',
                    args: {courseid: courseid}
                }])[0].done(function(newResponse) {
                    rendereVorlagenListe($container, newResponse, $overlay);
                    $container.find('.local-kursassistent-meldung').remove();
                    $container.append($('<div>', {
                        'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                        text: 'Vorlage wurde gelöscht.'
                    }));
                });
            }).fail(function() {
                $jaBtn.prop('disabled', false).text('Ja');
                Notification.alert('Fehler', 'Die Vorlage konnte nicht gelöscht werden.', 'OK');
            });
        });
        $delConfirm.append($jaBtn, $neinBtn);
        $row.append($delConfirm);
    }

    /**
     * Speichert eine neue Vorlage.
     *
     * @param {jQuery} $nameInput
     * @param {jQuery} $descInput
     * @param {jQuery} $globalCb
     * @param {jQuery} $bausteinListe
     * @param {jQuery} $aktListe
     * @param {jQuery} $container
     * @param {jQuery} $overlay
     * @param {jQuery} $saveBtn
     */
    function speichereVorlage($nameInput, $descInput, $globalCb, $bausteinListe, $aktListe,
            $container, $overlay, $saveBtn) {
        var name = $nameInput.val().trim();
        if (!name) {
            Notification.alert('Hinweis', 'Bitte gib einen Namen für die Vorlage ein.', 'OK');
            return;
        }

        var definition = [];

        // Baustein-Einträge sammeln.
        $bausteinListe.find('.local-kursassistent-sectpl-check:checked').each(function() {
            var typeid = parseInt($(this).val(), 10);
            var $textarea = $bausteinListe.find('.local-kursassistent-sectpl-inhalt[data-typeid="' + typeid + '"]');
            var inhalt = $textarea.length ? $textarea.val().trim() : '';
            definition.push({art: 'baustein', typeid: typeid, inhalt: inhalt});
        });

        // Aktivitäten-Einträge sammeln.
        $aktListe.find('[data-aktid]').each(function() {
            var modname = $(this).data('modname');
            var aktName = $(this).data('aktname');
            definition.push({art: 'aktivitaet', modname: modname, name: aktName});
        });

        if (definition.length === 0) {
            Notification.alert('Hinweis', 'Bitte wähle mindestens einen Baustein oder eine Aktivität aus.', 'OK');
            return;
        }

        var isglobal = $globalCb.is(':checked');

        $saveBtn.prop('disabled', true).text('Speichert …');

        Ajax.call([{
            methodname: 'local_kursassistent_save_section_template',
            args: {
                courseid: courseid,
                id: 0,
                name: name,
                description: $descInput.val().trim(),
                definition: JSON.stringify(definition),
                isglobal: isglobal
            }
        }])[0].done(function() {
            $saveBtn.prop('disabled', false).text('Vorlage speichern');
            // Vorlagenliste neu laden.
            Ajax.call([{
                methodname: 'local_kursassistent_get_section_templates',
                args: {courseid: courseid}
            }])[0].done(function(newResponse) {
                rendereVorlagenListe($container, newResponse, $overlay);
                $container.find('.local-kursassistent-meldung').remove();
                $container.append($('<div>', {
                    'class': 'local-kursassistent-meldung local-kursassistent-meldung-erfolg mt-2',
                    text: 'Vorlage wurde gespeichert.'
                }));
            });
        }).fail(function() {
            $saveBtn.prop('disabled', false).text('Vorlage speichern');
            Notification.alert('Fehler', 'Die Vorlage konnte nicht gespeichert werden.', 'OK');
        });
    }

    //  Statistik-Panel

    /**
     * Zeigt, welche Lernenden die den Aktivitäten zugeordneten Kompetenzen erreicht haben.
     *
     * Der Bereich bleibt leer, wenn das Kompetenzraster fehlt oder keine Kompetenz zugeordnet ist.
     *
     * @param {jQuery} $region Bereich der Dashboard-Seite
     */
    function rendereKompetenzStand($region) {
        var $inhalt = $region.find('[data-region="local-kursassistent-kompetenzen-inhalt"]');
        Ajax.call([{
            methodname: 'local_kursassistent_get_competency_status',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            if (!response.available) {
                return;
            }
            $region.removeClass('d-none');
            if (response.competencies.length === 0 || response.users.length === 0) {
                $inhalt.append($('<p>', {
                    'class': 'text-muted mb-0',
                    text: 'Es sind noch keine Kompetenzen den Aktivitäten zugeordnet oder keine Lernenden eingeschrieben.'
                }));
                return;
            }
            var $kopf = $('<tr>').append($('<th>', {scope: 'col', text: 'Kompetenz'}));
            $kopf.append($('<th>', {scope: 'col', 'class': 'text-center', text: 'Erreicht'}));
            response.users.forEach(function(user) {
                $kopf.append($('<th>', {scope: 'col', 'class': 'text-center small', text: user.fullname}));
            });
            var $tbody = $('<tbody>');
            response.competencies.forEach(function(komp) {
                var erreicht = {};
                komp.achieved.forEach(function(id) {
                    erreicht[id] = true;
                });
                var $zeile = $('<tr>').append($('<th>', {scope: 'row', 'class': 'font-weight-normal', text: komp.title}));
                $zeile.append($('<td>', {
                    'class': 'text-center text-nowrap',
                    text: komp.achieved.length + ' von ' + response.users.length
                }));
                response.users.forEach(function(user) {
                    var $zelle = $('<td>', {'class': 'text-center'});
                    if (erreicht[user.userid]) {
                        $zelle.append($('<i>', {'class': 'icon fa fa-check text-success m-0', title: 'Erreicht'}))
                            .append($('<span>', {'class': 'sr-only', text: 'Erreicht'}));
                    } else {
                        $zelle.append($('<span>', {'class': 'text-muted', 'aria-hidden': 'true', text: '–'}))
                            .append($('<span>', {'class': 'sr-only', text: 'Noch nicht erreicht'}));
                    }
                    $zeile.append($zelle);
                });
                $tbody.append($zeile);
            });
            var $tabelle = $('<table>', {'class': 'table table-sm table-striped local-kursassistent-kompetenz-table'});
            $tabelle.append($('<thead>').append($kopf), $tbody);
            $inhalt.append($('<div>', {'class': 'table-responsive'}).append($tabelle));
        }).fail(Notification.exception);
    }

    /**
     * Rendert das Statistik-Panel mit Fortschrittsbalken und Detail-Tabelle.
     *
     * @param {jQuery} $subpanel
     * @param {Boolean} [ohneKopf] Überschrift und Beschreibung weglassen (Dashboard hat eigene)
     */
    function rendereStatistikPanel($subpanel, ohneKopf) {
        if (!ohneKopf) {
            $subpanel.append($('<h5>', {text: 'Statistik – Teilnehmer-Abschluss'}));
            $subpanel.append($('<p>', {
                'class': 'small text-muted mb-3',
                text: 'Zeigt den Abschlussfortschritt der Teilnehmer für alle Aktivitäten mit Abschlussverfolgung.'
            }));
        }

        var $loader = $('<div>', {'class': 'text-center py-3'});
        $loader.append($('<span>', {'class': 'text-muted', text: 'Lade Statistik …'}));
        $subpanel.append($loader);

        Ajax.call([{
            methodname: 'local_kursassistent_get_course_statistics',
            args: {courseid: courseid}
        }])[0].done(function(response) {
            $loader.remove();

            if (!response.completionenabled) {
                $subpanel.append($('<div>', {
                    'class': 'alert alert-warning',
                    text: 'Die Abschlussverfolgung ist in diesem Kurs nicht aktiviert. ' +
                        'Bitte aktiviere sie zuerst in den Kurseinstellungen.'
                }));
                return;
            }

            if (response.activities.length === 0) {
                $subpanel.append($('<div>', {
                    'class': 'alert alert-info',
                    text: 'In diesem Kurs gibt es keine Aktivitäten mit Abschlussverfolgung.'
                }));
                return;
            }

            if (response.users.length === 0) {
                $subpanel.append($('<div>', {
                    'class': 'alert alert-info',
                    text: 'Es sind keine Teilnehmer in diesem Kurs eingeschrieben.'
                }));
                return;
            }

            // Kursweite Zusammenfassung.
            var totalPossible = response.activities.length * response.users.length;
            var totalCompleted = 0;
            response.activities.forEach(function(a) {
                totalCompleted += a.completedusers;
            });
            var overallPercent = totalPossible > 0 ? Math.round((totalCompleted / totalPossible) * 100) : 0;

            var $summary = $('<div>', {'class': 'local-kursassistent-stat-summary mb-3 p-3'});
            $summary.append($('<div>', {'class': 'local-kursassistent-stat-headline'})
                .append($('<span>', {'class': 'local-kursassistent-stat-percent', text: overallPercent + '%'}))
                .append($('<span>', {text: ' Gesamtfortschritt'}))
            );
            $summary.append($('<div>', {'class': 'small text-muted mt-1',
                text: response.users.length + ' Teilnehmer · ' + response.activities.length + ' Aktivitäten'
            }));
            var $overallBar = erzeugeBalken(overallPercent);
            $summary.append($overallBar);
            $subpanel.append($summary);

            // Fortschrittsbalken pro Aktivität, gruppiert nach Abschnitt und je Abschnitt einklappbar.
            var $balkenBereich = baueStatistikBalken(response.activities);

            $subpanel.append($balkenBereich);

            // Aufklappbare Detail-Tabelle – Kommentare parallel laden.
            var $detailToggle = $('<button>', {
                type: 'button',
                'class': 'btn btn-sm btn-outline-secondary mb-2',
                text: '▸ Detail-Tabelle einblenden'
            });
            var $detailBereich = $('<div>', {'class': 'd-none'});

            // Anmerkungen beim ersten Öffnen der Tabelle laden.
            var commentsLoaded = false;
            var commentsMap = {};

            $detailToggle.on('click', function() {
                if ($detailBereich.hasClass('d-none')) {
                    $detailBereich.removeClass('d-none');
                    $detailToggle.text('▾ Detail-Tabelle ausblenden');
                    // Tabelle nur beim ersten Öffnen aufbauen.
                    if (!commentsLoaded) {
                        commentsLoaded = true;
                        Ajax.call([{
                            methodname: 'local_kursassistent_get_student_comments',
                            args: {courseid: courseid}
                        }])[0].done(function(cResponse) {
                            cResponse.comments.forEach(function(c) {
                                commentsMap[noteKey(c.studentid, c.cmid)] = c.comment;
                            });
                            zeigeDetailTabelle($detailBereich, response, commentsMap);
                        }).fail(function() {
                            // Auch ohne Anmerkungen die Tabelle anzeigen.
                            zeigeDetailTabelle($detailBereich, response, commentsMap);
                        });
                    }
                } else {
                    $detailBereich.addClass('d-none');
                    $detailToggle.text('▸ Detail-Tabelle einblenden');
                }
            });

            // Der Hilfe-Knopf erklärt, dass die Zellen anklickbar sind.
            var $toggleRow = $('<div>', {'class': 'd-flex align-items-center mb-2'});
            $toggleRow.append($detailToggle, erstelleHilfeIcon('statistik_detail_help_title', 'statistik_detail_help'));
            $subpanel.append($toggleRow, $detailBereich);

        }).fail(function() {
            $loader.remove();
            $subpanel.append($('<div>', {
                'class': 'alert alert-danger',
                text: 'Statistik konnte nicht geladen werden.'
            }));
        });
    }

    /**
     * Erzeugt einen CSS-Fortschrittsbalken.
     *
     * @param {Number} percent 0–100
     * @return {jQuery}
     */
    function erzeugeBalken(percent) {
        var colorClass = 'local-kursassistent-bar-low';
        if (percent >= 75) {
            colorClass = 'local-kursassistent-bar-high';
        } else if (percent >= 40) {
            colorClass = 'local-kursassistent-bar-mid';
        }
        var $wrapper = $('<div>', {'class': 'local-kursassistent-bar-track'});
        var $fill = $('<div>', {
            'class': 'local-kursassistent-bar-fill ' + colorClass,
            style: 'width:' + percent + '%'
        });
        $wrapper.append($fill);
        return $wrapper;
    }

    /**
     * Schlüssel einer Anmerkung in der Map: Teilnehmer und Aktivität (0 = allgemein).
     *
     * @param {Number} userid
     * @param {Number} cmid
     * @return {String}
     */
    function noteKey(userid, cmid) {
        return userid + ':' + cmid;
    }

    /**
     * Setzt Aktivitäts- und Personenname in eine Beschriftungsvorlage ein.
     *
     * @param {String} template Vorlage mit den Platzhaltern @@A@@ und @@P@@
     * @param {String} activity Name der Aktivität
     * @param {String} person Name der Person
     * @return {String}
     */
    function fuelleBeschriftung(template, activity, person) {
        return template.split('@@A@@').join(activity).split('@@P@@').join(person);
    }

    /**
     * Baut den Kontext für das Template stat_table aus der Statistik-Antwort.
     *
     * @param {Object} response Antwort von get_course_statistics
     * @param {Object} commentsMap Schlüssel (Teilnehmer:Aktivität) → Anmerkung
     * @param {Object} labels Beschriftungsvorlagen mit den Platzhaltern @@A@@ und @@P@@
     * @return {Object}
     */
    function baueTabellenKontext(response, commentsMap, labels) {
        var completionMap = {};
        response.activities.forEach(function(a) {
            a.usercompletions.forEach(function(uc) {
                if (!completionMap[uc.userid]) {
                    completionMap[uc.userid] = {};
                }
                completionMap[uc.userid][a.cmid] = {
                    completed: uc.completed,
                    status: uc.status || (uc.completed ? 'done' : 'open'),
                    grade: uc.grade || '',
                    needsgrading: !!uc.needsgrading
                };
            });
        });

        var count = response.activities.length;
        var openCount = 0;
        var overdueCount = 0;
        var users = response.users.map(function(user) {
            var completed = 0;
            var hasOpen = false;
            var hasOverdue = false;
            var cells = response.activities.map(function(a) {
                var entry = (completionMap[user.userid] && completionMap[user.userid][a.cmid]) || {};
                var status = entry.status || 'open';
                var note = commentsMap[noteKey(user.userid, a.cmid)] || '';
                if (status === 'done') {
                    completed++;
                } else {
                    hasOpen = true;
                }
                if (status === 'overdue') {
                    hasOverdue = true;
                }
                var kannBewerten = a.modname === 'assign' && !!a.canrate;
                return {
                    userid: user.userid,
                    cmid: a.cmid,
                    sectionnum: a.sectionnum,
                    status: status,
                    statuslabel: labels.status[status],
                    grade: entry.grade || '',
                    needsgrading: kannBewerten && !!entry.needsgrading,
                    gradeurl: kannBewerten ? M.cfg.wwwroot + '/mod/assign/view.php?id=' + a.cmid +
                        '&action=grader&userid=' + user.userid : '',
                    gradelabel: kannBewerten ? fuelleBeschriftung(labels.rate, a.name, user.fullname) : '',
                    hasnote: note !== '',
                    note: note,
                    label: fuelleBeschriftung(labels.cell, a.name, user.fullname)
                };
            });
            if (hasOpen) {
                openCount++;
            }
            if (hasOverdue) {
                overdueCount++;
            }
            var general = commentsMap[noteKey(user.userid, 0)] || '';
            return {
                userid: user.userid,
                fullname: user.fullname,
                hasopen: hasOpen,
                hasoverdue: hasOverdue,
                cells: cells,
                total: completed + '/' + count + ' (' + (count > 0 ? Math.round((completed / count) * 100) : 0) + '%)',
                general: {
                    userid: user.userid,
                    cmid: 0,
                    hasnote: general !== '',
                    note: general,
                    label: fuelleBeschriftung(labels.general, '', user.fullname)
                }
            };
        });

        var overallDone = 0;
        var footerCells = response.activities.map(function(a) {
            overallDone += a.completedusers;
            var pct = a.totalusers > 0 ? Math.round((a.completedusers / a.totalusers) * 100) : 0;
            return {
                text: a.completedusers + '/' + a.totalusers + ' (' + pct + '%)',
                sectionnum: a.sectionnum,
                done: a.completedusers,
                all: a.totalusers
            };
        });
        var overallTotal = count * response.users.length;
        var overallPct = overallTotal > 0 ? Math.round((overallDone / overallTotal) * 100) : 0;

        // Abschnitte in der Reihenfolge der Spalten zusammenfassen.
        var sectionList = [];
        response.activities.forEach(function(a) {
            var last = sectionList[sectionList.length - 1];
            if (last && last.sectionnum === a.sectionnum) {
                last.colspan++;
            } else {
                sectionList.push({sectionnum: a.sectionnum, name: a.sectionname, colspan: 1});
            }
        });

        return {
            opencount: openCount,
            overduecount: overdueCount,
            sectionoptions: sectionList.map(function(sec) {
                return {sectionnum: sec.sectionnum, name: sec.name};
            }),
            sections: sectionList,
            activities: response.activities.map(function(a) {
                return {name: a.name, modname: a.modname, sectionnum: a.sectionnum};
            }),
            users: users,
            footer: {cells: footerCells, overall: overallDone + '/' + overallTotal + ' (' + overallPct + '%)'}
        };
    }

    /**
     * Zeigt die Teilnehmer × Aktivitäten Detail-Tabelle mit Anmerkungen je Aktivität.
     *
     * @param {jQuery} $container Ziel für die Tabelle
     * @param {Object} response Antwort von get_course_statistics
     * @param {Object} commentsMap Schlüssel (Teilnehmer:Aktivität) → Anmerkung
     * @return {Promise}
     */
    function zeigeDetailTabelle($container, response, commentsMap) {
        // Beschriftungen einmal mit Platzhaltern holen und je Zelle nur ersetzen.
        var titles = {};
        return Str.get_strings([
            {key: 'kommentar_zelle_aktivitaet', component: 'local_kursassistent',
                param: {aktivitaet: '@@A@@', person: '@@P@@'}},
            {key: 'kommentar_zelle_allgemein', component: 'local_kursassistent', param: {person: '@@P@@'}},
            {key: 'kommentar_titel_aktivitaet', component: 'local_kursassistent',
                param: {aktivitaet: '@@A@@', person: '@@P@@'}},
            {key: 'kommentar_titel_allgemein', component: 'local_kursassistent', param: {person: '@@P@@'}},
            {key: 'kommentar_fehler', component: 'local_kursassistent'},
            {key: 'kommentar_platzhalter', component: 'local_kursassistent'},
            {key: 'status_done', component: 'local_kursassistent'},
            {key: 'status_progress', component: 'local_kursassistent'},
            {key: 'status_open', component: 'local_kursassistent'},
            {key: 'status_overdue', component: 'local_kursassistent'},
            {key: 'statistik_bewerten', component: 'local_kursassistent',
                param: {aktivitaet: '@@A@@', person: '@@P@@'}}
        ]).then(function(strings) {
            var labels = {
                cell: strings[0],
                rate: strings[10],
                general: strings[1],
                status: {done: strings[6], progress: strings[7], open: strings[8], overdue: strings[9]}
            };
            titles = {cell: strings[2], general: strings[3], error: strings[4], placeholder: strings[5]};
            var context = baueTabellenKontext(response, commentsMap, labels);
            return Templates.renderForPromise('local_kursassistent/stat_table', context);
        }).then(function(result) {
            Templates.replaceNodeContents($container, result.html, result.js);
            bindeAnmerkungen($container, response, commentsMap, titles);
            bindeFilter($container);
            return null;
        }).catch(Notification.exception);
    }

    /**
     * Formatiert eine Zählung als Text wie "2/3 (67%)".
     *
     * @param {Number} done Erledigt
     * @param {Number} all Gesamt
     * @return {String}
     */
    function formatiereSumme(done, all) {
        return done + '/' + all + ' (' + (all > 0 ? Math.round((done / all) * 100) : 0) + '%)';
    }

    /**
     * Berechnet die Spalte Gesamt und die Fußzeile für die sichtbaren Aktivitäten neu.
     *
     * @param {jQuery} $container Container mit der Tabelle
     */
    function aktualisiereSummen($container) {
        $container.find('.local-kursassistent-stat-row').each(function() {
            var $cells = $(this).find('td[data-status]').not('.d-none');
            var done = $cells.filter('[data-status="done"]').length;
            $(this).find('.local-kursassistent-stat-total').text(formatiereSumme(done, $cells.length));
        });
        var summeDone = 0;
        var summeAll = 0;
        $container.find('tfoot td[data-done]').not('.d-none').each(function() {
            summeDone += parseInt($(this).attr('data-done'), 10);
            summeAll += parseInt($(this).attr('data-all'), 10);
        });
        $container.find('.local-kursassistent-stat-overall').text(formatiereSumme(summeDone, summeAll));
    }

    /**
     * Verdrahtet Filter und Abschnittsauswahl der Detail-Tabelle.
     *
     * @param {jQuery} $container Container mit der Tabelle
     */
    function bindeFilter($container) {
        var filter = 'all';
        var section = '';

        var wende = function() {
            $container.find('.local-kursassistent-stat-row').each(function() {
                var $row = $(this);
                var show = true;
                if (filter === 'open') {
                    show = $row.attr('data-hasopen') === 'true';
                } else if (filter === 'overdue') {
                    show = $row.attr('data-hasoverdue') === 'true';
                }
                $row.toggleClass('d-none', !show);
            });
            // Spalten eines nicht gewählten Abschnitts ausblenden.
            $container.find('[data-section]').each(function() {
                var $el = $(this);
                $el.toggleClass('d-none', section !== '' && $el.attr('data-section') !== String(section));
            });
            aktualisiereSummen($container);
            // Ein offener Anmerkungs-Editor passt nach einem Filterwechsel nicht mehr zur Ansicht.
            $container.find('.local-kursassistent-note-editor').remove();
        };

        $container.on('click', '.local-kursassistent-stat-filter', function() {
            filter = $(this).attr('data-filter');
            $container.find('.local-kursassistent-stat-filter').each(function() {
                var aktiv = $(this).attr('data-filter') === filter;
                $(this).attr('aria-pressed', aktiv ? 'true' : 'false')
                    .toggleClass('btn-primary', aktiv)
                    .toggleClass('btn-outline-primary', !aktiv);
            });
            wende();
        });

        $container.on('change', '.local-kursassistent-stat-section-select', function() {
            section = $(this).val();
            wende();
        });
    }

    /**
     * Verdrahtet die Zellen der Detail-Tabelle mit dem Editor für Anmerkungen.
     *
     * @param {jQuery} $container Container mit der Tabelle
     * @param {Object} response Antwort von get_course_statistics
     * @param {Object} commentsMap Schlüssel (Teilnehmer:Aktivität) → Anmerkung
     * @param {Object} titles Titelvorlagen und Fehlertext
     */
    function bindeAnmerkungen($container, response, commentsMap, titles) {
        var names = {};
        response.users.forEach(function(u) {
            names[u.userid] = u.fullname;
        });
        var activityNames = {};
        response.activities.forEach(function(a) {
            activityNames[a.cmid] = a.name;
        });
        var colspan = response.activities.length + 3;

        var schliesseEditor = function() {
            $container.find('.local-kursassistent-note-editor').remove();
        };

        $container.on('click', '.local-kursassistent-note-btn', function() {
            var $btn = $(this);
            var userid = parseInt($btn.attr('data-userid'), 10);
            var cmid = parseInt($btn.attr('data-cmid'), 10);
            var key = noteKey(userid, cmid);
            var title = fuelleBeschriftung(cmid > 0 ? titles.cell : titles.general, activityNames[cmid] || '', names[userid]);

            schliesseEditor();
            Templates.renderForPromise('local_kursassistent/stat_note_editor', {
                title: title,
                text: commentsMap[key] || ''
            }).then(function(result) {
                // Der Editor ist ein eigenständiger Block und wird hier in eine Tabellenzeile gesetzt.
                var $editor = $('<tr>', {'class': 'local-kursassistent-note-editor'})
                    .append($('<td>', {colspan: colspan, 'class': 'bg-light'}).append(result.html));
                $btn.closest('tr').after($editor);
                Templates.runTemplateJS(result.js);
                var $input = $editor.find('.local-kursassistent-note-input');
                $input.trigger('focus');

                $editor.find('.local-kursassistent-note-cancel').on('click', schliesseEditor);
                $editor.find('.local-kursassistent-note-save').on('click', function() {
                    var $save = $(this);
                    var newNote = $input.val().trim();
                    $save.prop('disabled', true);
                    Ajax.call([{
                        methodname: 'local_kursassistent_save_student_comment',
                        args: {courseid: courseid, studentid: userid, comment: newNote, cmid: cmid}
                    }])[0].done(function() {
                        commentsMap[key] = newNote;
                        $btn.attr('title', newNote);
                        $btn.find('.local-kursassistent-note-icon').toggleClass('d-none', newNote === '');
                        $btn.find('.local-kursassistent-note-text')
                            .text(newNote || titles.placeholder)
                            .toggleClass('text-muted', newNote === '');
                        schliesseEditor();
                    }).fail(function() {
                        $save.prop('disabled', false);
                        Notification.addNotification({message: titles.error, type: 'error'});
                    });
                });
                return null;
            }).catch(Notification.exception);
        });
    }

    /**
     * Bindet die allgemeinen Handler des Assistenten an das Dokument.
     */
    function bindeAllgemein() {
        $(document).on('click', '.local-kursassistent-navlink', function(e) {
            e.preventDefault();
            oeffneAssistent();
        });

        // Escape schließt das oberste Fenster des Assistenten, sofern kein Moodle-Dialog darüber liegt.
        // Auf der Dashboard-Seite führt Escape zurück in den Kurs, wenn gerade nichts eingegeben wird.
        $(document).on('keydown', function(e) {
            if (e.key !== 'Escape' || $('.modal.show').length) {
                return;
            }
            var $fenster = $('.local-kursassistent-overlay').not('.local-kursassistent-inline').last();
            if ($fenster.length) {
                $fenster.find('.local-kursassistent-close').first().trigger('click');
                return;
            }
            var $zu = $('[data-action="local-kursassistent-dashboard-close"]');
            if ($zu.length && !$(e.target).is('input, textarea, select')) {
                window.location.href = $zu.attr('href');
            }
        });

        $(document).on('click', '.local-kursassistent-close', function() {
            $(this).closest('.local-kursassistent-overlay').remove();
            if (etwasEingefuegt) {
                window.location.reload();
            }
        });

        $(document).on('click', '.local-kursassistent-fertig', function() {
            var $overlay = $(this).closest('.local-kursassistent-overlay');
            if (hatOffeneEingaben($overlay)) {
                navigiereMitWarnung($overlay, window.location.href, 'Fertig');
                return;
            }
            $overlay.remove();
            if (etwasEingefuegt) {
                window.location.reload();
            }
        });

        $(document).on('click', '.local-kursassistent-submit', function() {
            sendeAuswahl($(this).closest('.local-kursassistent-overlay'));
        });
    }

    /**
     * Öffnet nach der Rückkehr vom Moodle-Formular den Assistenten selbst wieder. Die Merkung
     * wird dabei verbraucht, ein erneutes Laden der Seite öffnet ihn nicht noch einmal.
     */
    function pruefeRueckkehr() {
        var ergebnis = Rueckkehr.leseErgebnis();
        var rueckkehr = Rueckkehr.lese(courseid);
        if (!rueckkehr) {
            return;
        }
        if (rueckkehr.zurueck) {
            // Der Wechsel kam vom Dashboard, dorthin geht es zurück.
            var ziel = new window.URL(rueckkehr.zurueck);
            if (ergebnis !== null) {
                ziel.searchParams.set('kaergebnis', ergebnis);
            }
            window.location.replace(ziel.toString());
            return;
        }
        Rueckkehr.loesche();
        oeffneAssistent(function($overlay) {
            zeigeRueckkehrErgebnis($overlay, rueckkehr, ergebnis);
        });
    }

    /**
     * Zeigt ein Werkzeug der Reiters Lernpfade und Übersicht auf der Dashboard-Seite.
     *
     * @param {jQuery} $container Bereich der Seite
     * @param {String} werkzeug uebersicht, abschluss, voraussetzungen oder lernpfad
     */
    function zeigeWerkzeug($container, werkzeug) {
        $container.empty().append($('<p>', {'class': 'text-muted', text: 'Lade Aktivitäten …'}));
        Ajax.call([{
            methodname: 'local_kursassistent_get_course_activities',
            args: {courseid: courseid, textfelder: werkzeug === 'uebersicht'}
        }])[0].done(function(response) {
            $container.empty();
            if (!response.completionenabled && werkzeug !== 'uebersicht') {
                $container.append($('<div>', {
                    'class': 'alert alert-warning',
                    text: 'Die Abschlussverfolgung ist in diesem Kurs nicht aktiviert. ' +
                        'Bitte aktiviere sie zuerst in den Kurseinstellungen.'
                }));
                $container.append($('<a>', {
                    href: M.cfg.wwwroot + '/course/edit.php?id=' + courseid,
                    'class': 'btn btn-primary btn-sm',
                    text: 'Kurseinstellungen öffnen'
                }));
                return;
            }
            if (werkzeug === 'abschluss') {
                rendereAbschlussPanel($container, response);
            } else if (werkzeug === 'voraussetzungen') {
                rendereVoraussetzungenPanel($container, response);
            } else if (werkzeug === 'lernpfad') {
                rendereLernpfadPanel($container, response);
            } else {
                rendereUebersichtPanel($container, response);
            }
        }).fail(function() {
            $container.empty().append($('<div>', {
                'class': 'alert alert-danger',
                text: 'Aktivitäten konnten nicht geladen werden.'
            }));
        });
    }

    /**
     * Liest die Rückkehr nach einem Moodle-Formular für die Dashboard-Seite.
     *
     * Gehört die Rückkehr zu einem anderen Bereich, wird dorthin gewechselt.
     *
     * @param {String} tab Aktueller Bereich
     * @return {Object|null|Boolean} Rückkehr und Ergebnis, null ohne Rückkehr, false beim Wechsel des Bereichs
     */
    function dashboardRueckkehr(tab) {
        var ergebnis = Rueckkehr.leseErgebnis();
        var rueckkehr = Rueckkehr.lese(courseid);
        if (!rueckkehr) {
            return null;
        }
        var ziel = ZIELTAB[rueckkehr.art] || tab;
        if (ziel !== tab) {
            var adresse = new window.URL(M.cfg.wwwroot + '/local/kursassistent/dashboard.php');
            adresse.searchParams.set('courseid', courseid);
            adresse.searchParams.set('tab', ziel);
            if (ergebnis !== null) {
                adresse.searchParams.set('kaergebnis', ergebnis);
            }
            window.location.replace(adresse.toString());
            return false;
        }
        Rueckkehr.loesche();
        return {rueckkehr: rueckkehr, ergebnis: ergebnis};
    }

    return {
        /**
         * Initialisiert den Kursassistenten für den aktuellen Kurs.
         *
         * @param {Number} cid Kurs-ID
         */
        init: function(cid) {
            courseid = cid;
            bindeAllgemein();
            pruefeRueckkehr();
        },

        /**
         * Initialisiert den Kursassistenten auf der Dashboard-Seite für den gewählten Kurs.
         *
         * @param {Number} cid Kurs-ID
         * @param {String} tab Gewählter Bereich (stand, bausteine, einrichtung, uebersicht)
         */
        initDashboard: function(cid, tab) {
            courseid = cid;
            dashboardAktiv = true;
            bindeAllgemein();
            var rk = dashboardRueckkehr(tab);
            if (rk === false) {
                return;
            }

            if (tab === 'stand') {
                var $stat = $('[data-region="local-kursassistent-stat"]');
                if ($stat.length) {
                    rendereStatistikPanel($stat, true);
                }
                var $kompetenzen = $('[data-region="local-kursassistent-kompetenzen"]');
                if ($kompetenzen.length) {
                    rendereKompetenzStand($kompetenzen);
                }
            }
            if (tab === 'bausteine' || tab === 'einrichtung') {
                var $inline = $('[data-region="local-kursassistent-inline"]');
                if ($inline.length) {
                    zeigeInline($inline, tab, function($overlay) {
                        if (rk) {
                            zeigeRueckkehrErgebnis($overlay, rk.rueckkehr, rk.ergebnis);
                        }
                    });
                }
            }
            if (tab === 'uebersicht') {
                var $werkzeug = $('[data-region="local-kursassistent-uebersicht"]');
                if (rk && rk.rueckkehr.vorher) {
                    rueckkehrNeu = {vorher: rk.rueckkehr.vorher, titel: rk.rueckkehr.titel};
                }
                if ($werkzeug.length) {
                    zeigeWerkzeug($werkzeug, 'uebersicht');
                    $('[data-region="local-kursassistent-werkzeuge"]').on('click', '[data-werkzeug]', function() {
                        var $knopf = $(this);
                        $knopf.closest('[data-region="local-kursassistent-werkzeuge"]').find('[data-werkzeug]')
                            .removeClass('active').attr('aria-pressed', 'false');
                        $knopf.addClass('active').attr('aria-pressed', 'true');
                        zeigeWerkzeug($werkzeug, $knopf.attr('data-werkzeug'));
                    });
                }
            }
        }
    };
});
